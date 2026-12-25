"""CloudVeil GPU worker — Windows Graphics Capture (D3D11/DXGI) + H.264.

Cross-vendor capture/encode (v1.3):
    * Any DXGI hardware adapter can capture the WGC window (NVIDIA/AMD/Intel).
    * NVIDIA -> PyNvVideoCodec NVENC (P6 HQ hardware encoder, preferred).
    * Intel QSV -> h264_qsv; AMD -> h264_amf; generic -> h264_mf.
    * libx264 software H.264 is the universal fallback, still served through
      the same HLS/MSE <video> pipeline (much faster than the old MJPEG path).
    * The daemon passes an explicit adapter id or "auto"; auto prefers a
      discrete NVIDIA/AMD adapter and otherwise uses the best integrated GPU.

Why Windows.Graphics.Capture instead of DXGI Desktop Duplication?
    DuplicateOutput() captures only the final pixels of a physical monitor. Our
    Wallpaper Engine popup is intentionally parked off-screen, so it has no
    pixels on any monitor for Desktop Duplication to copy. WGC captures the
    window's own D3D11/DXGI texture instead, works while occluded/off-screen,
    and hands it to us on the NVIDIA GPU without GDI or CPU JPEG encoding.

Pipeline:
    WPEOverlappedWallpaper HWND (off-screen)
      -> Windows.Graphics.Capture frame (D3D11 BGRA8 texture on RTX 4060)
      -> CopyResource to staging, Map/Unmap into padded BGRA buffer
      -> PyNvVideoCodec / NVENC H.264 (hardware, low-latency, no B-frames)
      -> independent MPEG-TS segments + live HLS playlist (hls.js + MSE)
Everything CPU-side is only a memory copy; no JPEG, no software codec.
"""
from __future__ import annotations

import argparse
from collections import deque
import ctypes
import ctypes.wintypes as wt
import json
import os
import signal
import sys
import time
import traceback
import uuid
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEPS = ROOT / '.pydeps'
if str(DEPS) not in sys.path:
    sys.path.insert(0, str(DEPS))

import numpy as np  # noqa: E402
import av  # noqa: E402
try:
    import PyNvVideoCodec as nv  # noqa: E402
    NV_IMPORT_ERROR = None
except Exception as _nv_exc:  # AMD/Intel-only machines need no NVIDIA DLL at runtime
    nv = None
    NV_IMPORT_ERROR = str(_nv_exc)
import winrt.windows.graphics.capture as wgc  # noqa: E402
import winrt.windows.graphics.directx as dx  # noqa: E402
import winrt.windows.graphics.directx.direct3d11 as d3drt  # noqa: E402
from winrt.runtime.interop import interface_pointer  # noqa: E402

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
d3d11 = ctypes.windll.d3d11
dxgi = ctypes.windll.dxgi
combase = ctypes.windll.combase
user32.SetProcessDPIAware()

GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x80
WS_EX_APPWINDOW = 0x40000
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_NOOWNERZORDER = 0x0200
OFFSCREEN_X, OFFSCREEN_Y = -20000, -20000
D3D11_USAGE_STAGING = 3
D3D11_CPU_ACCESS_READ = 0x20000
MAP_READ = 1


class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
    _fields_ = [('cb', wt.DWORD), ('PageFaultCount', wt.DWORD), ('PeakWorkingSetSize', ctypes.c_size_t),
                ('WorkingSetSize', ctypes.c_size_t), ('QuotaPeakPagedPoolUsage', ctypes.c_size_t),
                ('QuotaPagedPoolUsage', ctypes.c_size_t), ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t),
                ('QuotaNonPagedPoolUsage', ctypes.c_size_t), ('PagefileUsage', ctypes.c_size_t),
                ('PeakPagefileUsage', ctypes.c_size_t)]


def process_memory_mb() -> tuple[float, float]:
    try:
        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        psapi = ctypes.WinDLL('psapi', use_last_error=True)
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), wt.DWORD]
        if psapi.GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
            return round(counters.WorkingSetSize / 1048576, 1), round(counters.PeakWorkingSetSize / 1048576, 1)
    except Exception:
        pass
    return 0.0, 0.0


class CudaInterop:
    """Zero-readback bridge from a WGC D3D11 texture to NVENC GPU input.

    WGC's internal pool textures cannot be registered with CUDA directly. We
    CopyResource them (GPU-only) into one shared D3D11 texture registered once
    with CUDA Graphics Interop, copy the mapped array into a CUDA linear buffer
    with cudaMemcpy2DFromArrayAsync, then hand that device buffer straight to
    PyNvVideoCodec's GPU-input NVENC mode. The captured pixels never cross the
    CPU bus and no NumPy row copy / H2D upload is needed.
    """

    def __init__(self, width: int, height: int, enc_width: int, enc_height: int, device, context, nv_ordinal: int):
        import ctypes as C
        self.C = C
        self.width, self.height, self.enc_w, self.enc_h = width, height, enc_width, enc_height
        self.shared = C.c_void_p()
        self.device_ptr = C.c_void_p()
        self.resource = C.c_void_p()
        self.mapped = False
        self.registered = False
        self.closed = False
        try:
            dll = C.WinDLL(str(Path(nv.__file__).resolve().parent / 'cudart64_12.dll'))
            self.dll = dll

            def decl(name, restype, *args):
                fn = getattr(dll, name)
                fn.restype = restype
                fn.argtypes = list(args)
                return fn

            A, pv, sz = C.c_int, C.c_void_p, C.c_size_t
            self.set_device = decl('cudaSetDevice', A, C.c_int)
            self.malloc = decl('cudaMalloc', A, C.POINTER(pv), sz)
            self.free = decl('cudaFree', A, pv)
            self.reg = decl('cudaGraphicsD3D11RegisterResource', A, C.POINTER(pv), pv, C.c_uint)
            self.unreg = decl('cudaGraphicsUnregisterResource', A, pv)
            self.map = decl('cudaGraphicsMapResources', A, C.c_int, C.POINTER(pv), pv)
            self.unmap = decl('cudaGraphicsUnmapResources', A, C.c_int, C.POINTER(pv), pv)
            self.get_array = decl('cudaGraphicsSubResourceGetMappedArray', A, C.POINTER(pv), pv, C.c_uint, C.c_uint)
            self.copy_from_array = decl('cudaMemcpy2DFromArrayAsync', A, pv, sz, pv, sz, sz, sz, sz, C.c_int, pv)
            self.copy_2d = decl('cudaMemcpy2DAsync', A, pv, sz, pv, sz, sz, sz, C.c_int, pv)
            self.memset_2d = decl('cudaMemset2DAsync', A, pv, sz, C.c_int, sz, sz, pv)
            self.device_sync = decl('cudaDeviceSynchronize', A)
            self.error_string = decl('cudaGetErrorString', C.c_char_p, A)
            self._check(self.set_device(nv_ordinal), 'cudaSetDevice')
            self._check(self.malloc(C.byref(self.device_ptr), enc_width * enc_height * 4), 'cudaMalloc')
            # Our own D3D11 shared texture: BGRA8, default usage, SRV+RT bind,
            # MISC_SHARED so CUDA can register it. WGC internal textures are
            # not CUDA-registerable (cudaErrorInvalidResourceHandle 400).
            sdesc = D3D11_TEXTURE2D_DESC(width, height, 1, 1, 87, 1, 0, 0, 0x28, 0, 0x2)
            check(vt(device, 5, ctypes.c_long, ctypes.POINTER(D3D11_TEXTURE2D_DESC), ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(device, ctypes.byref(sdesc), None, ctypes.byref(self.shared)), 'CreateTexture2D CUDA shared')
            self._check(self.reg(C.byref(self.resource), self.shared, 0), 'cudaGraphicsD3D11RegisterResource')
            self.registered = True
            self.device_sync()
            self.device = device
            self.context = context
            self.nv_frame = NvGpuInputFrame(enc_width, enc_height, self.device_ptr.value)
        except Exception:
            self.close()
            raise

    def _check(self, rc: int, what: str):
        if rc:
            try:
                message = self.error_string(rc).decode('utf-8', 'replace')
            except Exception:
                message = str(rc)
            raise RuntimeError(f'{what} failed (CUDA {rc}: {message})')

    def submit(self, texture: int):
        C = self.C
        # Entirely on the GPU: WGC frame -> shared texture -> CUDA mapped array
        # -> linear CUDA buffer, with the odd padded column duplicated.
        vt(self.context, 47, None, ctypes.c_void_p, ctypes.c_void_p)(self.context, self.shared, ctypes.c_void_p(texture))
        self._check(self.map(1, C.byref(self.resource), None), 'cudaGraphicsMapResources')
        self.mapped = True
        try:
            cuda_array = C.c_void_p()
            self._check(self.get_array(C.byref(cuda_array), self.resource, 0, 0), 'cudaGraphicsSubResourceGetMappedArray')
            self._check(self.copy_from_array(self.device_ptr, self.enc_w * 4, cuda_array, 0, 0, self.width * 4, self.height, 3, None), 'cudaMemcpy2DFromArrayAsync')
            rc = self.copy_2d(ctypes.c_void_p(self.device_ptr.value + (self.enc_w - 1) * 4), self.enc_w * 4,
                              ctypes.c_void_p(self.device_ptr.value + (self.width - 1) * 4), self.enc_w * 4, 4, self.height, 3, None)
            if rc:
                self._check(self.memset_2d(ctypes.c_void_p(self.device_ptr.value + (self.enc_w - 1) * 4), self.enc_w * 4, 0, 4, self.height, None), 'pad CUDA column')
        finally:
            self._check(self.unmap(1, C.byref(self.resource), None), 'cudaGraphicsUnmapResources')
            self.mapped = False
        self._check(self.device_sync(), 'cudaDeviceSynchronize')
        return self.nv_frame

    def submit_wgc_frame(self, frame):
        surface = frame.surface
        raw = interface_pointer(surface)
        access = ctypes.c_void_p()
        check(vt(raw, 0, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(raw, ctypes.byref(IID_IDirect3DDxgiInterfaceAccess), ctypes.byref(access)), 'QI IDirect3DDxgiInterfaceAccess')
        tex = ctypes.c_void_p()
        try:
            try:
                check(vt(access, 3, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(access, ctypes.byref(IID_ID3D11Texture2D), ctypes.byref(tex)), 'GetInterface ID3D11Texture2D')
            finally:
                release(access)
            return self.submit(tex.value)
        finally:
            release(tex)
            try:
                surface.close()
            except Exception:
                pass

    def close(self):
        if getattr(self, 'closed', True):
            return
        self.closed = True
        try:
            if self.registered:
                self.unreg(self.resource)
                self.registered = False
            if self.device_ptr.value:
                self.free(self.device_ptr)
                self.device_ptr = ctypes.c_void_p()
            if self.shared.value:
                release(self.shared)
                self.shared = ctypes.c_void_p()
        except Exception:
            pass


class NvGpuInputFrame:
    """Object exposing CUDA Array Interface for PyNvVideoCodec GPU input mode."""
    def __init__(self, width: int, height: int, device_ptr: int):
        self.__cuda_array_interface__ = {'shape': (height, width, 4), 'strides': (width * 4, 4, 1), 'typestr': '|u1', 'data': (int(device_ptr), False), 'version': 3}

    def cuda(self):
        return self


def log(line: str) -> None:
    print(line, file=sys.stderr, flush=True)


class GUID(ctypes.Structure):
    _fields_ = [('Data1', wt.DWORD), ('Data2', wt.WORD), ('Data3', wt.WORD), ('Data4', ctypes.c_ubyte * 8)]

    @classmethod
    def parse(cls, value: str):
        return cls.from_buffer_copy(uuid.UUID(value).bytes_le)


IID_IDXGIFactory1 = GUID.parse('770aae78-f26f-4dba-a829-253c83d1b387')
IID_IDXGIAdapter1 = GUID.parse('29038f61-3839-4626-91fd-086879011a05')
IID_IGraphicsCaptureItemInterop = GUID.parse('3628e81b-3cac-4c60-b7f4-23ce0e0c3356')
IID_IGraphicsCaptureItem = GUID.parse('79c3f95b-31f7-4ec2-a464-632ef5d30760')
IID_IDirect3DDxgiInterfaceAccess = GUID.parse('a9b3d012-3df2-4ee3-b8d1-8695f457d3c1')
IID_ID3D11Texture2D = GUID.parse('6f15aaf2-d208-4e89-9ab4-489535d34f9c')


class DXGI_ADAPTER_DESC1(ctypes.Structure):
    _fields_ = [('Description', wt.WCHAR * 128), ('VendorId', wt.UINT), ('DeviceId', wt.UINT), ('SubSysId', wt.UINT), ('Revision', wt.UINT),
                ('DedicatedVideoMemory', ctypes.c_size_t), ('DedicatedSystemMemory', ctypes.c_size_t), ('SharedSystemMemory', ctypes.c_size_t),
                ('AdapterLuidLow', wt.DWORD), ('AdapterLuidHigh', wt.LONG), ('Flags', wt.UINT)]


class D3D11_TEXTURE2D_DESC(ctypes.Structure):
    _fields_ = [('Width', wt.UINT), ('Height', wt.UINT), ('MipLevels', wt.UINT), ('ArraySize', wt.UINT), ('Format', wt.UINT),
                ('SampleCount', wt.UINT), ('SampleQuality', wt.UINT), ('Usage', wt.UINT), ('BindFlags', wt.UINT), ('CPUAccessFlags', wt.UINT), ('MiscFlags', wt.UINT)]


class D3D11_MAPPED_SUBRESOURCE(ctypes.Structure):
    _fields_ = [('pData', ctypes.c_void_p), ('RowPitch', wt.UINT), ('DepthPitch', wt.UINT)]


def check(hr: int, what: str) -> int:
    if hr < 0:
        raise OSError(f'{what} failed hr=0x{hr & 0xffffffff:08x}')
    return hr


def vt(ptr, index, restype=ctypes.c_long, *argtypes):
    table = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    return ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(table[index])


def release(ptr) -> None:
    if ptr:
        try:
            vt(ptr.value if hasattr(ptr, 'value') else ptr, 2, ctypes.c_ulong)()
        except Exception:
            pass


def wrap_com(ptr: int, typ):
    pyapi = ctypes.pythonapi
    pyapi.PyCapsule_New.restype = ctypes.py_object
    pyapi.PyCapsule_New.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p]
    capsule = pyapi.PyCapsule_New(ctypes.c_void_p(ptr), b'winrt.interface', None)
    import winrt._winrt as wr
    return wr.wrap_interface(capsule, typ)


def enum_adapters():
    factory = ctypes.c_void_p()
    check(dxgi.CreateDXGIFactory1(ctypes.byref(IID_IDXGIFactory1), ctypes.byref(factory)), 'CreateDXGIFactory1')
    adapters = []
    for i in range(8):
        adapter = ctypes.c_void_p()
        hr = vt(factory, 12, ctypes.c_long, wt.UINT, ctypes.POINTER(ctypes.c_void_p))(factory, i, ctypes.byref(adapter))
        if hr < 0:
            break
        qi = ctypes.c_void_p()
        check(vt(adapter, 0, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(adapter, ctypes.byref(IID_IDXGIAdapter1), ctypes.byref(qi)), 'QI IDXGIAdapter1')
        desc = DXGI_ADAPTER_DESC1()
        check(vt(qi, 10, ctypes.c_long, ctypes.POINTER(DXGI_ADAPTER_DESC1))(qi, ctypes.byref(desc)), 'GetDesc1')
        release(qi)
        adapters.append({'index': i, 'name': str(desc.Description), 'vendor': int(desc.VendorId), 'deviceId': int(desc.DeviceId),
                         'dedicated': int(desc.DedicatedVideoMemory), 'shared': int(desc.SharedSystemMemory),
                         'flags': int(desc.Flags), 'ptr': int(adapter.value)})
    return factory, adapters


VENDOR_NAMES = {0x10de: 'NVIDIA', 0x8086: 'Intel', 0x1002: 'AMD', 0x1022: 'AMD', 0x5143: 'Qualcomm', 0x1414: 'Microsoft'}
PREFERRED_ENCODER = {'NVIDIA': ('NVENC H.264', 'nvenc', True),
                     'Intel': ('Intel Quick Sync H.264', 'qsv', True),
                     'AMD': ('AMD AMF H.264', 'amf', True)}


def discover_adapters() -> list[dict]:
    """Enumerate usable DXGI hardware adapters without activating an encoder."""
    factory, raw = enum_adapters()
    try:
        hardware = [a for a in raw if not (a['flags'] & 2)]
        # Auto order: real discrete GPUs first, then the largest/most capable
        # integrated adapter. This is only a preference; every entry remains
        # manually selectable in the panel.
        order = sorted(hardware, key=lambda a: (a['vendor'] in (0x10de, 0x1002) and a['dedicated'] >= 512 * 1048576,
                                                 a['dedicated'], a['shared']), reverse=True)
        recommended = order[0]['index'] if order else None
        result = []
        for a in hardware:
            vendor = VENDOR_NAMES.get(a['vendor'], 'Other')
            label, backend, hardware_encode = PREFERRED_ENCODER.get(vendor, ('Media Foundation H.264', 'mf', None))
            result.append({'id': str(a['index']), 'index': a['index'], 'name': a['name'], 'vendor': vendor,
                           'vendorId': a['vendor'], 'deviceId': a['deviceId'],
                           'dedicatedMemoryMB': round(a['dedicated'] / 1048576), 'sharedMemoryMB': round(a['shared'] / 1048576),
                           'recommended': a['index'] == recommended, 'preferredEncoder': label, 'preferredBackend': backend,
                           'preferredHardware': hardware_encode})
        return result
    finally:
        for a in raw:
            release(a['ptr'])
        release(factory)


def select_adapter(selector: str, hardware: list[dict]) -> dict:
    if not hardware:
        raise RuntimeError('No DXGI hardware adapter found')
    if selector in (None, '', 'auto'):
        return next((a for a in hardware if a['recommended']), hardware[0])
    text = str(selector).strip()
    chosen = next((a for a in hardware if str(a['index']) == text or a['name'] == text), None)
    if not chosen:
        raise RuntimeError(f'GPU adapter {selector!r} not found (available: ' + ', '.join(f"{a['index']}={a['name']}" for a in hardware) + ')')
    return chosen


def find_window(title: str, timeout: float) -> int | None:
    deadline = time.monotonic() + timeout
    enumproc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    while time.monotonic() < deadline:
        matches: list[int] = []

        def callback(hwnd, _):
            n = user32.GetWindowTextLengthW(hwnd)
            if n:
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if buf.value == title:
                    matches.append(hwnd)
            return True

        user32.EnumWindows(enumproc(callback), 0)
        if matches:
            return matches[0]
        time.sleep(0.08)
    return None


def park_and_resize(hwnd: int, width: int, height: int) -> None:
    exstyle = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
    user32.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (int(exstyle) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW)
    flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
    for _ in range(4):
        user32.SetWindowPos(hwnd, 0, OFFSCREEN_X, OFFSCREEN_Y, width, height, flags)
        time.sleep(0.08)
        rect = wt.RECT()
        if user32.GetWindowRect(hwnd, ctypes.byref(rect)) and rect.left == OFFSCREEN_X and rect.top == OFFSCREEN_Y and (rect.right - rect.left) == width and (rect.bottom - rect.top) == height:
            return


class GpuPipeline:
    def __init__(self, item, hwnd: int, fps: int, hls_dir: Path, gpu_index, bitrate: int, encoder_preference: str = 'auto'):
        self.item = item
        self.hwnd = hwnd
        self.fps = fps
        self.hls_dir = hls_dir
        self.bitrate = bitrate
        self.encoder_preference = encoder_preference or 'auto'
        self.running = True
        # perf_counter is QPC-backed (sub-microsecond) on Windows; time.monotonic
        # there can be quantised to the 15.6 ms timer tick and produce duplicate
        # 90 kHz timestamps for two consecutive frames.
        self.started = time.perf_counter()
        self.last_stamp = 0
        self.segments: list[dict] = []
        self.next_seq = 0
        self.current_packets: list[dict] = []
        self.current_start = 0
        self.frames_out = 0
        self.frames_in = 0
        self.frames_skipped = 0
        self.pending_input = 0
        self.last_stats_at = self.started
        self.last_stats_frames = 0
        self.profile_read = 0.0
        self.profile_encode = 0.0
        self.profile_frames = 0
        self.min_interval = 1.0 / self.fps
        self.frame_credit = self.min_interval
        self.last_arrival = None
        self.segment_started_at = None
        self.pending_pts = deque()
        self.template = None
        self.template_stream = None
        self.staging = None
        self.source_texture = None
        self.cuda_interop = None
        self._init_d3d(gpu_index)
        self._init_encoder()

    def _init_d3d(self, gpu_index: int):
        hardware = discover_adapters()
        chosen = select_adapter(str(gpu_index), hardware)
        self.adapter = {k: v for k, v in chosen.items()}
        self.gpu_name = chosen['name']
        self.gpu_vendor = chosen['vendor']
        self.gpu_dedicated_mb = chosen['dedicatedMemoryMB']
        self.nv_ordinal = max(0, sum(1 for a in hardware if a['vendor'] == 'NVIDIA' and a['index'] <= chosen['index']) - 1)
        factory, adapters = enum_adapters()
        raw_adapter = next(a for a in adapters if a['index'] == chosen['index'])
        self.device = ctypes.c_void_p()
        self.context = ctypes.c_void_p()
        level = ctypes.c_uint()
        dxgi_device = ctypes.c_void_p()
        inspectable = ctypes.c_void_p()
        try:
            hr = d3d11.D3D11CreateDevice(ctypes.c_void_p(raw_adapter['ptr']), 0, None, 0x20, None, 0, 7, ctypes.byref(self.device), ctypes.byref(level), ctypes.byref(self.context))
            check(hr, 'D3D11CreateDevice')
            check(vt(self.device, 0, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(self.device, ctypes.byref(GUID.parse('54ec77fa-1377-44e6-8c32-88fd5f44c84c')), ctypes.byref(dxgi_device)), 'QI IDXGIDevice')
            check(d3d11.CreateDirect3D11DeviceFromDXGIDevice(ctypes.c_void_p(dxgi_device.value), ctypes.byref(inspectable)), 'CreateDirect3D11DeviceFromDXGIDevice')
            self.rt_device = wrap_com(inspectable.value, d3drt.IDirect3DDevice)
        finally:
            release(dxgi_device)
            release(inspectable)
            for a in adapters:
                release(a['ptr'])
            release(factory)

    def _encoder_candidates(self) -> list[str]:
        """Ordered encoder backends for the selected adapter / user override."""
        vendor = self.gpu_vendor
        if vendor == 'NVIDIA':
            auto = (['nvenc'] if nv is not None else []) + ['mf', 'x264']
        elif vendor == 'Intel':
            auto = ['qsv', 'mf', 'x264']
        elif vendor == 'AMD':
            auto = ['amf', 'mf', 'x264']
        else:
            auto = ['mf', 'x264']
        pref = (self.encoder_preference or 'auto').lower()
        if pref == 'auto':
            return auto
        # A manual encoder request is tried first, then the vendor chain is
        # still available as a safety net so a bad choice never leaves a black
        # screen on another machine.
        return [pref] + [x for x in auto if x != pref] + ([] if 'x264' in auto else ['x264'])

    def _init_nvenc(self):
        if nv is None:
            raise RuntimeError('PyNvVideoCodec/NVIDIA runtime unavailable: ' + str(NV_IMPORT_ERROR))
        kwargs = dict(codec='h264', preset='P6', tuning_info='high_quality', rc='cbr',
                      fps=self.fps, gop=self.gop, bf=0, bitrate=self.bitrate, maxbitrate=self.bitrate,
                      vbvbufsize=max(2_000_000, self.bitrate // 2), multipass='fullres')
        # Preferred NVIDIA path: pixels stay on the GPU from WGC through NVENC.
        # The CPU only submits driver calls (~1 ms/frame instead of staging
        # Map + NumPy copy + H2D upload). Set NCMWE_NVENC_INPUT=cpu to compare
        # or work around unusual drivers.
        input_mode = os.environ.get('NCMWE_NVENC_INPUT', 'cuda').lower()
        if input_mode not in ('cpu', 'host'):
            try:
                bridge = CudaInterop(self.source_w, self.source_h, self.enc_w, self.enc_h, self.device, self.context, self.nv_ordinal)
                try:
                    self.encoder = nv.CreateEncoder(self.enc_w, self.enc_h, 'ARGB', False, gpu_id=self.nv_ordinal, **kwargs)
                except Exception:
                    bridge.close()
                    raise
                self.cuda_interop = bridge
                self.nvenc_input = 'cuda-interop'
            except Exception as exc:
                log(f'WARN NVENC GPU input unavailable ({exc}); using CPU-input NVENC')
                self.cuda_interop = None
        if self.cuda_interop is None:
            self.encoder = nv.CreateEncoder(self.enc_w, self.enc_h, 'ARGB', True, gpu_id=self.nv_ordinal, **kwargs)
            self.nvenc_input = 'cpu-upload'
        import io
        self.sequence_params = bytes(self.encoder.GetSequenceParams())
        self.template = av.open(io.BytesIO(self.sequence_params), format='h264')
        self.template_stream = self.template.streams.video[0]
        self.encoder_kind = 'nvenc'
        self.encoder_backend = 'nvenc'
        self.encoder_label = 'NVENC H.264'
        self.encoder_preset = 'P6 high_quality'
        self.encoder_hardware = True

    def _init_pyav(self, backend: str):
        """Open a cross-vendor H.264 encoder through PyAV/FFmpeg.

        QSV (Intel), AMF (AMD) and Media Foundation consume NV12 frames.
        libx264 consumes YUV420P. BGRA -> target conversion is performed by
        PyAV's libswscale; the WGC texture readback itself is unchanged.
        """
        if backend == 'qsv':
            codec, pix, label = 'h264_qsv', 'nv12', 'Intel Quick Sync H.264'
            options = {'preset': 'veryfast', 'global_quality': '22', 'look_ahead': '0'}
            preset, hardware = 'veryfast · quality22', True
        elif backend == 'amf':
            codec, pix, label = 'h264_amf', 'nv12', 'AMD AMF H.264'
            options = {'usage': 'lowlatency', 'quality': 'speed', 'rc': 'cbr', 'bf': '0'}
            preset, hardware = 'lowlatency · speed · CBR', True
        elif backend == 'mf':
            codec, pix, label = 'h264_mf', 'nv12', 'Media Foundation H.264'
            options = {'scenario': 'live_streaming', 'rate_control': 'cbr'}
            preset, hardware = 'live_streaming · CBR', None
        elif backend == 'x264':
            codec, pix, label = 'libx264', 'yuv420p', 'libx264 (CPU) H.264'
            options = {'preset': 'veryfast', 'tune': 'zerolatency', 'crf': '18', 'profile': 'main'}
            preset, hardware = 'veryfast · zerolatency · CRF18', False
        else:
            raise ValueError(f'unsupported encoder {backend!r}')
        ctx = av.CodecContext.create(av.codec.Codec(codec, 'w'))
        ctx.options = dict(options)
        ctx.width, ctx.height, ctx.pix_fmt = self.enc_w, self.enc_h, pix
        ctx.time_base = Fraction(1, self.fps)
        ctx.framerate = Fraction(self.fps, 1)
        ctx.bit_rate = self.bitrate
        ctx.gop_size = self.gop
        ctx.max_b_frames = 0
        ctx.open()
        self.encoder = ctx
        self.encoder_kind = 'pyav'
        self.encoder_backend = backend
        self.encoder_label = label
        self.encoder_preset = preset
        self.encoder_hardware = hardware
        self.pyav_pix = pix
        self.pyav_frame_index = 0
        self.template = None
        self.template_stream = None

    def _init_encoder(self):
        size = self.item.size
        self.source_w, self.source_h = int(size.width), int(size.height)
        # H.264 4:2:0 wants even dimensions. WGC windows can be odd (1587).
        self.enc_w = (self.source_w + 1) & ~1
        self.enc_h = (self.source_h + 1) & ~1
        self.gop = max(2, int(round(self.fps * 0.5)))
        self.pool = wgc.Direct3D11CaptureFramePool.create(self.rt_device, dx.DirectXPixelFormat.B8_G8_R8_A8_UINT_NORMALIZED, 2, (self.source_w, self.source_h))
        self.session = self.pool.create_capture_session(self.item)
        for prop, value in [('is_cursor_capture_enabled', False), ('is_border_required', False), ('include_secondary_windows', False)]:
            try:
                setattr(self.session, prop, value)
            except Exception:
                pass
        self.pad_buf = np.empty((self.enc_h, self.enc_w, 4), dtype=np.uint8)
        self.pad_flat = self.pad_buf.reshape(-1)
        errors = []
        for backend in self._encoder_candidates():
            try:
                if backend == 'nvenc':
                    self._init_nvenc()
                else:
                    self._init_pyav(backend)
                break
            except Exception as exc:
                errors.append(f'{backend}: {exc}')
                log(f'WARN encoder {backend} unavailable on {self.gpu_name}: {exc}')
        else:
            raise RuntimeError('No usable H.264 encoder: ' + ' | '.join(errors))
        self.session.start_capture()
        log('READY ' + json.dumps({'sourceWidth': self.source_w, 'sourceHeight': self.source_h, 'width': self.enc_w, 'height': self.enc_h,
                                   'gpu': self.gpu_name, 'gpuVendor': self.gpu_vendor, 'adapterId': self.adapter['id'],
                                   'encoder': self.encoder_label, 'backend': self.encoder_backend, 'hardwareEncode': self.encoder_hardware,
                                   'inputPath': self.nvenc_input if self.encoder_kind == 'nvenc' else ('cpu-buffer' if self.encoder_backend == 'qsv' else 'system-buffer'),
                                   'preset': self.encoder_preset, 'bitrate': self.bitrate, 'capture': 'Windows.Graphics.Capture (D3D11)',
                                   'fps': self.fps, 'gop': self.gop, 'encoderFallbacks': errors}))

    def _wrap_pyav_packet(self, packet) -> dict:
        return {'data': bytes(packet), 'picture_type': 3 if packet.is_keyframe else 0}

    def _encode_frame(self, arrival: float, frame_data=None, gpu_frame=None) -> list:
        """Submit one captured frame; return encoded packets (possibly empty)."""
        self.frames_in += 1
        # Strictly increasing presentation timestamps are mandatory for
        # MPEG-TS muxing. The +1 guard protects against timer quantization too.
        stamp = max(1, int((arrival - self.started) * 90000), self.last_stamp + 1)
        self.last_stamp = stamp
        self.pending_pts.append(stamp)
        if self.encoder_kind == 'nvenc':
            pic = nv.NV_ENC_PIC_PARAMS()
            pic.inputTimeStamp = self.frames_in - 1
            if self.cuda_interop is not None:
                return self.encoder.Encode(self.cuda_interop.submit_wgc_frame(gpu_frame), pic)
            return self.encoder.Encode(self.pad_flat, pic)
        frame = av.VideoFrame.from_ndarray(self.pad_buf, format='bgra')
        if self.pyav_pix != 'bgra':
            # Explicit conversion also fixes the encoded stream to limited-range
            # 4:2:0; HD playback (CEF/MSE hardware decoder) expects that layout.
            frame = frame.reformat(width=self.enc_w, height=self.enc_h, format=self.pyav_pix)
        frame.pts = self.pyav_frame_index
        self.pyav_frame_index += 1
        return [self._wrap_pyav_packet(p) for p in self.encoder.encode(frame)]

    def _finish_encoder(self) -> list:
        if self.encoder_kind == 'nvenc':
            return self.encoder.EndEncode()
        return [self._wrap_pyav_packet(p) for p in self.encoder.encode(None)]

    def _ensure_staging(self, tex: int):
        desc = D3D11_TEXTURE2D_DESC()
        vt(tex, 10, None, ctypes.POINTER(D3D11_TEXTURE2D_DESC))(tex, ctypes.byref(desc))
        if desc.Width != self.source_w or desc.Height != self.source_h:
            raise RuntimeError(f'Capture size changed: {desc.Width}x{desc.Height} (expected {self.source_w}x{self.source_h})')
        sdesc = D3D11_TEXTURE2D_DESC(desc.Width, desc.Height, 1, 1, desc.Format, 1, 0, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ, 0)
        staging = ctypes.c_void_p()
        check(vt(self.device, 5, ctypes.c_long, ctypes.POINTER(D3D11_TEXTURE2D_DESC), ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(self.device, ctypes.byref(sdesc), None, ctypes.byref(staging)), 'CreateTexture2D staging')
        self.staging = staging

    def _read_frame(self, frame) -> np.ndarray:
        surface = frame.surface
        raw = interface_pointer(surface)
        access = ctypes.c_void_p()
        check(vt(raw, 0, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(raw, ctypes.byref(IID_IDirect3DDxgiInterfaceAccess), ctypes.byref(access)), 'QI IDirect3DDxgiInterfaceAccess')
        tex = ctypes.c_void_p()
        try:
            check(vt(access, 3, ctypes.c_long, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(access, ctypes.byref(IID_ID3D11Texture2D), ctypes.byref(tex)), 'GetInterface ID3D11Texture2D')
        finally:
            release(access)
        try:
            if self.staging is None:
                self._ensure_staging(tex.value)
            vt(self.context, 47, None, ctypes.c_void_p, ctypes.c_void_p)(self.context, self.staging, tex)
            mapped = D3D11_MAPPED_SUBRESOURCE()
            check(vt(self.context, 14, ctypes.c_long, ctypes.c_void_p, wt.UINT, wt.UINT, wt.UINT, ctypes.POINTER(D3D11_MAPPED_SUBRESOURCE))(self.context, self.staging, 0, MAP_READ, 0, ctypes.byref(mapped)), 'Map staging')
            try:
                row_bytes = self.source_w * 4
                src = np.ctypeslib.as_array(ctypes.cast(mapped.pData, ctypes.POINTER(ctypes.c_ubyte)), shape=(self.source_h, mapped.RowPitch))[:, :row_bytes]
                np.copyto(self.pad_buf[:self.source_h, :self.source_w, :].reshape(self.source_h, row_bytes), src)
                if self.enc_w > self.source_w:
                    self.pad_buf[:self.source_h, self.source_w:self.enc_w, :] = self.pad_buf[:self.source_h, self.source_w - 1:self.source_w, :]
                if self.enc_h > self.source_h:
                    self.pad_buf[self.source_h:self.enc_h, :, :] = self.pad_buf[self.source_h - 1:self.source_h, :, :]
            finally:
                vt(self.context, 15, None, ctypes.c_void_p, wt.UINT)(self.context, self.staging, 0)
        finally:
            release(tex)
        try:
            surface.close()
        except Exception:
            pass
        return self.pad_flat

    def _publish_playlist(self):
        if not self.segments:
            return
        target = max(1, int(np.ceil(max(s['duration'] for s in self.segments))))
        lines = ['#EXTM3U', '#EXT-X-VERSION:3', f'#EXT-X-TARGETDURATION:{target}', f'#EXT-X-MEDIA-SEQUENCE:{self.segments[0]["seq"]}', '#EXT-X-INDEPENDENT-SEGMENTS']
        for seg in self.segments:
            lines.append(f'#EXTINF:{seg["duration"]:.6f},')
            lines.append(seg['name'])
        data = ('\n'.join(lines) + '\n').encode('ascii')
        tmp = self.hls_dir / 'index.m3u8.tmp'
        # The Node server may be reading index.m3u8 at this exact instant.
        # Windows rejects rename-over-open-file, so retry briefly. A failed
        # refresh is harmless: the previous valid playlist stays playable and
        # the next segment will publish again.
        try:
            tmp.write_bytes(data)
            for attempt in range(30):
                try:
                    os.replace(tmp, self.hls_dir / 'index.m3u8')
                    return
                except PermissionError:
                    time.sleep(0.004)
            log('WARN playlist busy; keeping previous valid playlist')
        except OSError as exc:
            log('WARN playlist write: ' + str(exc))

    def _flush_segment(self):
        if not self.current_packets:
            return
        import io
        seq = self.next_seq
        self.next_seq += 1
        buf = io.BytesIO()
        out = av.open(buf, 'w', format='mpegts')
        if self.template_stream is not None:
            stream = out.add_stream_from_template(self.template_stream)
        else:
            # PyAV's cross-vendor encoders emit in-band SPS/PPS; a normal
            # H.264 MPEG-TS stream muxer carries them into every IDR segment.
            stream = out.add_stream('h264', rate=self.fps)
            stream.cctx.width = self.enc_w
            stream.cctx.height = self.enc_h
            stream.cctx.pix_fmt = 'yuv420p'
            stream.time_base = Fraction(1, 90000)
        wall_pts = [int(p.get('wallPts', 0)) for p in self.current_packets]
        if any(b <= a for a, b in zip(wall_pts, wall_pts[1:])):
            log('WARN non-monotonic capture PTS: ' + ','.join(str(x) for x in wall_pts[:40]))
        previous_pts = -1
        for packet_index, packet in enumerate(self.current_packets):
            # GPU worker stamps frames with a 90 kHz wall-clock PTS before
            # encoding, so playback stays real-time even when the source is
            # slower than the requested FPS (e.g. 30 fps video at 60 target).
            pts = int(packet.get('wallPts', 0))
            pkt = av.Packet(bytes(packet['data']))
            pkt.pts = pts
            pkt.dts = pts
            pkt.time_base = Fraction(1, 90000)
            pkt.stream = stream
            try:
                out.mux(pkt)
            except Exception as exc:
                log(f'WARN mux packet index={packet_index}/{len(self.current_packets)} pts={pts} prev={previous_pts} type={int(packet["picture_type"])} size={len(packet["data"])} first={wall_pts[0]} last={wall_pts[-1]} error={exc}')
                raise
            previous_pts = pts
        out.close()
        name = f'seg_{seq:06d}.ts'
        tmp = self.hls_dir / (name + '.tmp')
        tmp.write_bytes(buf.getvalue())
        os.replace(tmp, self.hls_dir / name)
        duration = max(0.03, time.perf_counter() - (self.segment_started_at or self.started))
        self.segment_started_at = None
        self.segments.append({'seq': seq, 'name': name, 'duration': duration, 'bytes': len(buf.getvalue()), 'start_frame': int(self.current_packets[0].get('wallPts', self.current_packets[0].get('timestamp', 0)))})
        # Keep ~8 seconds of DVR history for hls.js to catch up / recover.
        keep = max(8, int(round(8.0 / max(0.05, self.gop / self.fps))))
        while len(self.segments) > keep:
            old = self.segments.pop(0)
            try:
                (self.hls_dir / old['name']).unlink(missing_ok=True)
            except Exception:
                pass
        self._publish_playlist()

    def _consume_encoded(self, packets):
        for packet in packets:
            self.frames_out += 1
            # NVENC preserves submission order here (no B-frames). The wrapper
            # may renumber inputTimeStamp, so pair each output with the wall
            # clock PTS we queued for its input frame.
            packet['wallPts'] = self.pending_pts.popleft() if self.pending_pts else max(1, self.frames_out * 90000 // self.fps)
            typ = int(packet['picture_type'])
            if typ == 3 and self.current_packets:
                try:
                    self._flush_segment()
                except Exception as exc:
                    # One damaged/invalid segment must not kill the entire GPU
                    # pipeline. Drop that group and continue at the next IDR.
                    log('WARN skipped segment after mux error: ' + str(exc) + ' | ' + ' | '.join(line.strip() for line in traceback.format_exc().splitlines() if line.strip()))
                self.current_packets = []
                self.current_start = int(packet['wallPts'])
            if not self.current_packets:
                self.segment_started_at = time.perf_counter()
            self.current_packets.append(packet)

    def run(self) -> int:
        import io
        msg = wt.MSG()
        try:
            while self.running:
                while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                    user32.TranslateMessage(ctypes.byref(msg))
                    user32.DispatchMessageW(ctypes.byref(msg))
                frame = self.pool.try_get_next_frame()
                if frame is None:
                    time.sleep(0.001)
                    continue
                arrival = time.perf_counter()
                if self.last_arrival is None:
                    self.frame_credit = self.min_interval
                else:
                    # Allow up to two intervals of credit so fractional rates
                    # (30 fps source -> 24 fps target) keep a 4:1 cadence instead
                    # of collapsing to every-other-frame 15 fps.
                    self.frame_credit = min(self.min_interval * 2, self.frame_credit + (arrival - self.last_arrival))
                self.last_arrival = arrival
                if self.frame_credit + 0.004 < self.min_interval:
                    # Target FPS is below the compositor rate: drop whole frames
                    # evenly with a credit accumulator rather than burst/dry spells.
                    self.frames_skipped += 1
                    try:
                        frame.close()
                    except Exception:
                        pass
                    continue
                self.frame_credit = max(0.0, self.frame_credit - self.min_interval)
                if self.cuda_interop is not None:
                    # Zero-readback path: the WGC frame is consumed straight on
                    # the GPU. No staging texture, Map, NumPy copy or H2D.
                    encode_started = time.perf_counter()
                    try:
                        packets = self._encode_frame(arrival, gpu_frame=frame)
                    finally:
                        try:
                            frame.close()
                        except Exception:
                            pass
                    self.profile_encode += time.perf_counter() - encode_started
                else:
                    read_started = time.perf_counter()
                    try:
                        frame_data = self._read_frame(frame)
                    finally:
                        try:
                            frame.close()
                        except Exception:
                            pass
                    encode_started = time.perf_counter()
                    packets = self._encode_frame(arrival, frame_data=frame_data)
                    self.profile_read += encode_started - read_started
                    self.profile_encode += time.perf_counter() - encode_started
                self.profile_frames += 1
                if packets:
                    self._consume_encoded(packets)
                now = time.perf_counter()
                if now - self.last_stats_at >= 0.5:
                    elapsed = now - self.last_stats_at
                    produced = self.frames_out - self.last_stats_frames
                    rss, peak = process_memory_mb()
                    log('STATS ' + json.dumps({'fps': round(produced / elapsed, 1), 'frames': self.frames_out, 'captured': self.frames_in, 'skipped': self.frames_skipped, 'segments': self.next_seq, 'queuedPackets': len(self.current_packets), 'lastSegmentBytes': self.segments[-1]['bytes'] if self.segments else 0, 'rssMB': rss, 'peakRSSMB': peak, 'readMs': round(self.profile_read / max(1, self.profile_frames) * 1000, 2), 'encodeMs': round(self.profile_encode / max(1, self.profile_frames) * 1000, 2), 'encoder': self.encoder_backend, 'inputPath': self.nvenc_input if self.encoder_kind == 'nvenc' else 'cpu-buffer'}))
                    self.last_stats_at = now
                    self.last_stats_frames = self.frames_out
        finally:
            try:
                pending = self._finish_encoder()
                if pending:
                    self._consume_encoded(pending)
                self._flush_segment()
            except Exception as exc:
                log('WARN flush ' + str(exc))
            for closeable in ('session', 'pool'):
                try:
                    getattr(self, closeable, None) and getattr(self, closeable).close()
                except Exception:
                    pass
            if self.template is not None:
                try:
                    self.template.close()
                except Exception:
                    pass
            if self.cuda_interop is not None:
                try:
                    self.cuda_interop.close()
                except Exception:
                    pass
        return 0


def main() -> int:
    try:
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument('--title')
    ap.add_argument('--width', type=int)
    ap.add_argument('--height', type=int)
    ap.add_argument('--fps', type=int, default=30)
    ap.add_argument('--bitrate', type=int, default=30_000_000)
    ap.add_argument('--hls-dir')
    ap.add_argument('--gpu', type=int, default=None, help='deprecated numeric adapter id alias')
    ap.add_argument('--adapter', default='auto', help='auto or a DXGI adapter id from --list-gpus')
    ap.add_argument('--encoder', default='auto', choices=['auto', 'nvenc', 'qsv', 'amf', 'mf', 'x264'])
    ap.add_argument('--wait', type=float, default=14)
    ap.add_argument('--report-gpu', action='store_true')
    ap.add_argument('--list-gpus', action='store_true')
    args = ap.parse_args()
    if args.list_gpus:
        try:
            print(json.dumps({'adapters': discover_adapters()}, ensure_ascii=False))
            return 0
        except Exception as exc:
            log('ERROR GPU discovery: ' + str(exc))
            return 4
    if not all((args.title, args.width, args.height, args.hls_dir)):
        ap.error('--title, --width, --height and --hls-dir are required unless --list-gpus is used')
    try:
        combase.RoInitialize(1)
    except Exception:
        pass
    hwnd = find_window(args.title, args.wait)
    if not hwnd:
        log(f'ERROR window {args.title!r} was not found')
        return 2
    park_and_resize(hwnd, args.width, args.height)
    interop = ctypes.c_void_p()
    hstr = ctypes.c_void_p()
    try:
        class_text = 'Windows.Graphics.Capture.GraphicsCaptureItem'
        check(combase.WindowsCreateString(class_text, len(class_text), ctypes.byref(hstr)), 'WindowsCreateString')
        check(combase.RoGetActivationFactory(hstr, ctypes.byref(IID_IGraphicsCaptureItemInterop), ctypes.byref(interop)), 'RoGetActivationFactory')
        item_raw = ctypes.c_void_p()
        check(vt(interop, 3, ctypes.c_long, wt.HWND, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(interop, hwnd, ctypes.byref(IID_IGraphicsCaptureItem), ctypes.byref(item_raw)), 'CreateForWindow')
        item = wrap_com(item_raw.value, wgc.GraphicsCaptureItem)
    finally:
        release(interop)
        if hstr.value:
            combase.WindowsDeleteString(hstr)
    hls_dir = Path(args.hls_dir)
    hls_dir.mkdir(parents=True, exist_ok=True)
    for old in hls_dir.glob('*'):
        try:
            if old.is_file():
                old.unlink()
        except Exception:
            pass
    adapter_selector = str(args.gpu) if args.gpu is not None and args.adapter == 'auto' else args.adapter
    pipeline = GpuPipeline(item, hwnd, max(8, min(60, args.fps)), hls_dir, adapter_selector, args.bitrate, args.encoder)

    def stop(_signum, _frame):
        pipeline.running = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        return pipeline.run()
    except Exception as exc:
        log('ERROR ' + type(exc).__name__ + ': ' + str(exc))
        log('TRACE ' + ' | '.join(line.strip() for line in traceback.format_exc().splitlines() if line.strip()))
        return 5


if __name__ == '__main__':
    sys.exit(main())
