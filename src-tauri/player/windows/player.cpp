#define _WIN32_WINNT 0x0A00
#define NOMINMAX
#include <windows.h>
#include <timeapi.h>
#include <d3d11.h>
#include <d3dcompiler.h>
#include <dxgi1_3.h>



#include <mmdeviceapi.h>
#include <functiondiscoverykeys_devpkey.h>
#include <wrl/client.h>
#include <cmath>
#include <cstring>
#include <memory>
#include <new>

using Microsoft::WRL::ComPtr;
#define CHECK(call) do { HRESULT hr = (call); if (FAILED(hr)) return hr; } while (false)

static constexpr DXGI_FORMAT format = DXGI_FORMAT_B8G8R8A8_UNORM;

struct Params {
    float rows[4][4];
    float gains[3][4];
    float offsets[3][4];
    float blend[4];
};
struct MediaInfo {
    double time, duration;
    unsigned decoded;
    int paused, ended, seeking;
    long error;
};
struct Surface {
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11ShaderResourceView> resource;
    ComPtr<ID3D11RenderTargetView> target;
    unsigned width = 0, height = 0;
};
#include <mpv/client.h>
#include <mpv/render.h>
#include <string>
#include <vector>
#include <atomic>
#include <cstdint>
static std::string utf8(const wchar_t* name) {
    int size=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,name,-1,nullptr,0,nullptr,nullptr);
    if(size<=1)return {};
    std::string result(size,0);
    WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,name,-1,result.data(),size,nullptr,nullptr);
    result.resize(size-1);
    return result;
}
static bool software_only(){return GetEnvironmentVariableW(L"HS_LITE_CPU",nullptr,0)>0;}
struct Source {
    mpv_handle* player=nullptr;
    mpv_render_context* renderer=nullptr;
    Surface frame;
    unsigned decoded=0;
    bool loaded=false, direct=false, failed=false;
    std::atomic<bool> repaint{true};
    std::vector<unsigned char> rgba;
    std::string endpoint;
    double lastVolume=-1,lastRate=-1;
    int muted=1;
    ~Source(){
        if(renderer){mpv_render_context_set_update_callback(renderer,nullptr,nullptr);mpv_render_context_free(renderer);}
        if(player)mpv_terminate_destroy(player);
    }
    void pump(){
        if(!player)return;
        while(auto* event=mpv_wait_event(player,0)){
            if(event->event_id==MPV_EVENT_NONE)break;
            if(event->event_id==MPV_EVENT_FILE_LOADED)loaded=true;
            if(event->event_id==MPV_EVENT_END_FILE && event->data &&
               static_cast<mpv_event_end_file*>(event->data)->reason==MPV_END_FILE_REASON_ERROR) failed=true;
        }
    }
    template<typename T> T get(const char* key,mpv_format fmt,T initial){
        T value=initial;return mpv_get_property(player,key,fmt,&value)<0?initial:value;
    }
    HRESULT open(ID3D11Device* dev,const wchar_t* path){
        auto file=utf8(path);
        if(file.empty())return E_INVALIDARG;
        player=mpv_create();if(!player)return E_FAIL;
        for(auto entry:{"config=no","load-scripts=no","input-default-bindings=no","input-vo-keyboard=no","osc=no","osd-level=0","sub-auto=no","audio-file-auto=no","keep-open=yes","idle=yes","pause=yes","mute=yes","vo=libmpv","terminal=no","audio-display=no","hwdec-software-fallback=1","ytdl=no","load-unsafe-playlists=no"}){
            std::string option=entry;auto sep=option.find('=');
            mpv_set_option_string(player,option.substr(0,sep).c_str(),option.c_str()+sep+1);
        }
        mpv_set_option_string(player,"hwdec",software_only()?"no":"auto-safe");
        if(mpv_initialize(player)<0)return E_FAIL;
        char gpu[]="d3d11",cpu[]="sw";
        struct {void* device;} init{dev};
        mpv_render_param hw[]={{MPV_RENDER_PARAM_API_TYPE,gpu},{MPV_RENDER_PARAM_D3D11_INIT_PARAMS,&init},{}};
        mpv_render_param sw[]={{MPV_RENDER_PARAM_API_TYPE,cpu},{}};
        direct=!software_only()&&mpv_render_context_create(&renderer,player,hw)>=0;
        if(!direct){
            renderer=nullptr;
            if(mpv_render_context_create(&renderer,player,sw)<0)return E_FAIL;
            mpv_set_property_string(player,"hwdec",software_only()?"no":"auto-copy");
        }
        mpv_render_context_set_update_callback(renderer,[](void* p){static_cast<Source*>(p)->repaint.store(true);},this);
        const char* args[]={"loadfile",file.c_str(),"replace",nullptr};
        return mpv_command(player,args)<0?E_FAIL:S_OK;
    }
    HRESULT paint(ID3D11DeviceContext* context){
        int block=0;
        int size[]={int(frame.width),int(frame.height)};
        size_t stride=(size_t(size[0])*4+63)&~size_t(63);
        struct {void* tex;} target{frame.texture.Get()};
        char format[]="bgr0";
        mpv_render_param hw[]={{MPV_RENDER_PARAM_D3D11_FBO,&target},{MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,&block},{}};
        if(!direct)rgba.resize(stride*size[1]+64);
        auto data=direct?nullptr:reinterpret_cast<void*>((uintptr_t(rgba.data())+63)&~uintptr_t(63));
        mpv_render_param sw[]={{MPV_RENDER_PARAM_SW_SIZE,size},{MPV_RENDER_PARAM_SW_FORMAT,format},{MPV_RENDER_PARAM_SW_STRIDE,&stride},{MPV_RENDER_PARAM_SW_POINTER,data},{MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,&block},{}};
        if(mpv_render_context_render(renderer,direct?hw:sw)<0)return E_FAIL;
        if(!direct)context->UpdateSubresource(frame.texture.Get(),0,nullptr,data,UINT(stride),0);
        decoded++;return S_OK;
    }
};
static const char shader[] = R"(
cbuffer Settings : register(b0) {
 float4 rows[4]; float4 gains[3]; float4 offsets[3]; float4 blend;
};
Texture2D a : register(t0);
Texture2D b : register(t1);
SamplerState sampleLinear : register(s0);
struct Varying { float4 pos : SV_Position; float2 uv : TEXCOORD0; };
Varying vs(uint id : SV_VertexID) {
 Varying o;
 o.uv = float2((id << 1) & 2, id & 2);
 o.pos = float4(2*o.uv.x-1, 1-2*o.uv.y, 0, 1);
 return o;
}
float3 layer(Texture2D t, float2 xy, int n) {
 float3 p=float3(xy, 1);
 float2 uv=float2(dot(p,rows[n*2].xyz),dot(p,rows[n*2+1].xyz));
 if (any(uv<0) || any(uv>1)) return 0;
 float4 rgba=t.SampleLevel(sampleLinear,uv,0);
 if (blend.z==0) return rgba.rgb * lerp(1,rgba.a,gains[n].w);
 float3 linearRGB=pow(max(rgba.rgb,0),2.2);
 return saturate(linearRGB * gains[n].rgb + offsets[n].rgb) * lerp(1,rgba.a,gains[n].w);
}
float4 ps(Varying i) : SV_Target {
 float3 rgb=layer(a,i.uv,0);
 if (blend.x>0) rgb=lerp(rgb, layer(b,i.uv,1), blend.x);
 if (blend.z==0) return float4(rgb*blend.y,1);
 return float4(pow(saturate(rgb*gains[2].rgb+offsets[2].rgb),1.0/2.2)*blend.y,1);
}
)";
struct Engine {
    bool com = false;
    HWND window = nullptr;
    HMONITOR monitor = nullptr;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;


    ComPtr<IDXGIFactory2> factory;
    ComPtr<IDXGISwapChain1> chain;
    ComPtr<ID3D11Texture2D> back_buffer;
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> pixel;
    ComPtr<ID3D11SamplerState> sampler;
    ComPtr<ID3D11Buffer> constants;
    ComPtr<IMMDeviceEnumerator> endpoints;
    ComPtr<IMMDeviceCollection> devices;
    Surface scene, copy_small;
    ComPtr<ID3D11Texture2D> staging;
    unsigned width = 0, height = 0;
    LONG x = 0, y = 0;
    bool monitor_pending = false;

    ~Engine() {
        close_output();
        devices.Reset();
        endpoints.Reset();



        if (com) CoUninitialize();
    }
    HRESULT init() {
        CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
        com = true;
        auto create=[&](D3D_DRIVER_TYPE driver,UINT flags){
            return D3D11CreateDevice(nullptr,driver,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT|flags,
                nullptr,0,D3D11_SDK_VERSION,device.ReleaseAndGetAddressOf(),nullptr,context.ReleaseAndGetAddressOf());
        };
        if(FAILED(create(D3D_DRIVER_TYPE_HARDWARE,D3D11_CREATE_DEVICE_VIDEO_SUPPORT))&&
           FAILED(create(D3D_DRIVER_TYPE_HARDWARE,0)))CHECK(create(D3D_DRIVER_TYPE_WARP,0));
        ComPtr<ID3D10Multithread> locking;
        CHECK(device.As(&locking));
        locking->SetMultithreadProtected(TRUE);
        ComPtr<IDXGIDevice> dxgi;
        ComPtr<IDXGIAdapter> adapter;
        CHECK(device.As(&dxgi));
        CHECK(dxgi->GetAdapter(&adapter));
        CHECK(adapter->GetParent(IID_PPV_ARGS(&factory)));

        ComPtr<ID3DBlob> code;
        CHECK(D3DCompile(shader, sizeof(shader)-1, nullptr, nullptr, nullptr, "vs", "vs_4_0",
                         D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &code, nullptr));
        CHECK(device->CreateVertexShader(code->GetBufferPointer(), code->GetBufferSize(), nullptr, &vertex));
        code.Reset();
        CHECK(D3DCompile(shader, sizeof(shader)-1, nullptr, nullptr, nullptr, "ps", "ps_4_0",
                         D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &code, nullptr));
        CHECK(device->CreatePixelShader(code->GetBufferPointer(), code->GetBufferSize(), nullptr, &pixel));
        D3D11_SAMPLER_DESC sample = {};
        sample.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        sample.AddressU = sample.AddressV = sample.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        sample.ComparisonFunc = D3D11_COMPARISON_NEVER;
        sample.MaxLOD = D3D11_FLOAT32_MAX;
        CHECK(device->CreateSamplerState(&sample, &sampler));
        D3D11_BUFFER_DESC buffer = {};
        buffer.ByteWidth = sizeof(Params);
        buffer.Usage = D3D11_USAGE_DEFAULT;
        buffer.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        return device->CreateBuffer(&buffer, nullptr, &constants);
    }

    HRESULT make_surface(Surface& out, unsigned w, unsigned h, const D3D11_SUBRESOURCE_DATA* data = nullptr) {
        if (!w || !h || w > 16384 || h > 16384) return E_INVALIDARG;
        Surface next;
        D3D11_TEXTURE2D_DESC desc = {};
        desc.Width = w;
        desc.Height = h;
        desc.MipLevels = desc.ArraySize = 1;
        desc.Format = format;
        desc.SampleDesc.Count = 1;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
        CHECK(device->CreateTexture2D(&desc, data, &next.texture));
        CHECK(device->CreateShaderResourceView(next.texture.Get(), nullptr, &next.resource));
        CHECK(device->CreateRenderTargetView(next.texture.Get(), nullptr, &next.target));
        next.width = w;
        next.height = h;
        out = std::move(next);
        return S_OK;
    }

    HRESULT video_frame(Source& source, bool) {
        if(!source.renderer||!source.loaded)return S_FALSE;
        if(!source.repaint.exchange(false)&&source.decoded)return S_FALSE;
        uint64_t flags=mpv_render_context_update(source.renderer);
        if(!(flags&MPV_RENDER_UPDATE_FRAME)&&source.decoded)return S_FALSE;
        auto w=source.get<int64_t>("dwidth",MPV_FORMAT_INT64,0);
        auto h=source.get<int64_t>("dheight",MPV_FORMAT_INT64,0);
        if(w<=0||h<=0||w>16384||h>16384)return S_FALSE;
        if(source.frame.width!=w||source.frame.height!=h)
            CHECK(make_surface(source.frame,unsigned(w),unsigned(h)));
        return source.paint(context.Get());
    }
    void draw(Surface& dest, ID3D11ShaderResourceView* a, ID3D11ShaderResourceView* b, const Params& params) {
        ID3D11RenderTargetView* view = dest.target.Get();
        D3D11_VIEWPORT viewport = {0,0,float(dest.width),float(dest.height),0,1};
        context->RSSetViewports(1, &viewport);
        context->OMSetRenderTargets(1, &view, nullptr);
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context->VSSetShader(vertex.Get(), nullptr, 0);
        context->PSSetShader(pixel.Get(), nullptr, 0);
        ID3D11Buffer* buffer = constants.Get();
        ID3D11SamplerState* sample = sampler.Get();
        ID3D11ShaderResourceView* resources[] = {a,b};
        context->UpdateSubresource(buffer,0,nullptr,&params,0,0);
        context->PSSetConstantBuffers(0,1,&buffer);
        context->PSSetSamplers(0,1,&sample);
        context->PSSetShaderResources(0,2,resources);
        context->Draw(3,0);
        resources[0] = resources[1] = nullptr;
        context->PSSetShaderResources(0,2,resources);
        context->OMSetRenderTargets(0,nullptr,nullptr);
    }

    void close_output() {
        back_buffer.Reset();
        chain.Reset();
        if (window) DestroyWindow(window);
        window = nullptr;
        monitor = nullptr;
    }
    HRESULT output(LONG left, LONG top, unsigned w, unsigned h) {
        if (!w || !h) { close_output(); return S_OK; }
        if (chain && x==left && y==top && width==w && height==h) return S_OK;
        POINT point = {left + LONG(w)/2, top + LONG(h)/2};
        HMONITOR target = MonitorFromPoint(point, MONITOR_DEFAULTTONULL);
        if (!target) return HRESULT_FROM_WIN32(ERROR_DEVICE_NOT_CONNECTED);
        if (chain) {
            back_buffer.Reset();
            if (!SetWindowPos(window, HWND_TOPMOST, left, top, w, h, SWP_NOACTIVATE))
                return HRESULT_FROM_WIN32(GetLastError());
            CHECK(chain->ResizeBuffers(2, w, h, format, 0));
            CHECK(chain->GetBuffer(0, IID_PPV_ARGS(&back_buffer)));
            x = left; y = top; width = w; height = h; monitor = target;
            return S_OK;
        }
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                                 L"Static", L"HS File Lite Program", WS_POPUP,
                                 left, top, w, h, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
        if (!window) return HRESULT_FROM_WIN32(GetLastError());
        DXGI_SWAP_CHAIN_DESC1 desc = {};
        desc.Width = w; desc.Height = h; desc.Format = format;
        desc.SampleDesc.Count = 1;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 2;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
        HRESULT hr = factory->CreateSwapChainForHwnd(device.Get(), window, &desc, nullptr, nullptr, &chain);
        if (SUCCEEDED(hr)) hr = chain->GetBuffer(0, IID_PPV_ARGS(&back_buffer));
        if (FAILED(hr)) { close_output(); return hr; }
        ComPtr<IDXGIDevice1> latency;
        if (SUCCEEDED(device.As(&latency))) latency->SetMaximumFrameLatency(1);
        factory->MakeWindowAssociation(window, DXGI_MWA_NO_ALT_ENTER);
        x = left; y = top; width = w; height = h; monitor = target;
        return S_OK;
    }

    HRESULT present() {
        if (!chain) return S_FALSE;
        if (!IsWindow(window)) return HRESULT_FROM_WIN32(ERROR_DEVICE_NOT_CONNECTED);
        MONITORINFO info = {};
        info.cbSize = sizeof(info);
        if (MonitorFromWindow(window, MONITOR_DEFAULTTONULL) != monitor ||
            !GetMonitorInfoW(monitor, &info) ||
            info.rcMonitor.left != x || info.rcMonitor.top != y ||
            info.rcMonitor.right - x != static_cast<LONG>(width) ||
            info.rcMonitor.bottom - y != static_cast<LONG>(height)) return HRESULT_FROM_WIN32(ERROR_DEVICE_NOT_CONNECTED);
        context->CopyResource(back_buffer.Get(), scene.texture.Get());
        if (!IsWindowVisible(window)) ShowWindow(window, SW_SHOWNOACTIVATE);
        const HRESULT hr = chain->Present(1, DXGI_PRESENT_DO_NOT_WAIT);
        return hr == DXGI_ERROR_WAS_STILL_DRAWING ? S_FALSE : hr;
    }

    HRESULT monitor_frame(unsigned char* pixels, unsigned w, unsigned h) {
        if (!scene.texture) return S_FALSE;
        if (copy_small.width != w || copy_small.height != h || !staging) {
            CHECK(make_surface(copy_small,w,h));
            D3D11_TEXTURE2D_DESC desc;
            copy_small.texture->GetDesc(&desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            staging.Reset();
            CHECK(device->CreateTexture2D(&desc,nullptr,&staging));
            monitor_pending = false;
        }
        bool ready = false;
        if (monitor_pending) {
            D3D11_MAPPED_SUBRESOURCE mapped;
            const HRESULT hr = context->Map(staging.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped);
            if (hr == DXGI_ERROR_WAS_STILL_DRAWING) return S_FALSE;
            if (FAILED(hr)) return hr;
            for (unsigned row=0; row<h; ++row)
                std::memcpy(pixels+row*w*4, static_cast<unsigned char*>(mapped.pData)+row*mapped.RowPitch,w*4);
            context->Unmap(staging.Get(),0);
            ready = true;
        }
        Params p = {};
        p.rows[0][0] = p.rows[1][1] = p.blend[1] = 1;
        for (int i=0;i<3;++i) p.gains[0][i] = p.gains[2][i] = 1;
        draw(copy_small, scene.resource.Get(), nullptr, p);
        context->CopyResource(staging.Get(),copy_small.texture.Get());
        if (!chain) context->Flush();
        monitor_pending = true;
        return ready ? S_OK : S_FALSE;
    }
};

extern "C" {
long hs_create(Engine** out) {
    auto engine = std::unique_ptr<Engine>(new (std::nothrow) Engine);
    if (!engine) return E_OUTOFMEMORY;
    CHECK(engine->init());
    *out = engine.release();
    return S_OK;
}
void hs_destroy(Engine* e) { delete e; }
void hs_timer(int enabled) { if (enabled) timeBeginPeriod(1); else timeEndPeriod(1); }
void hs_pump() {
    MSG msg;
    while (PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
}
long hs_video(Engine* e, const wchar_t* url, Source** out) {
    auto source = std::unique_ptr<Source>(new (std::nothrow) Source);
    if (!source) return E_OUTOFMEMORY;
    CHECK(source->open(e->device.Get(),url));
    *out = source.release();
    return S_OK;
}
long hs_image(Engine* e, const unsigned char* rgba, unsigned w, unsigned h, Source** out) {
    auto source = std::unique_ptr<Source>(new (std::nothrow) Source);
    if (!source) return E_OUTOFMEMORY;
    D3D11_SUBRESOURCE_DATA data = {rgba,w*4,0};
    CHECK(e->make_surface(source->frame,w,h,&data));
    source->decoded = 1;
    *out = source.release();
    return S_OK;
}
void hs_source_free(Source* s) { delete s; }
void hs_dimensions(Source* s, unsigned* w, unsigned* h) { *w=s->frame.width; *h=s->frame.height; }
long hs_frame(Engine* e, Source* s, int prime) { return e->video_frame(*s,prime!=0); }
int hs_ready(Source* s){s->pump();return !s->player||s->loaded?4:0;}
MediaInfo hs_info(Source* s) {
    MediaInfo result={};result.decoded=s->decoded;
    if(!s->player)return result;
    s->pump();
    if(s->failed)result.error=E_FAIL;
    if(!s->loaded)return result;
    result.time=s->get("time-pos",MPV_FORMAT_DOUBLE,0.);
    result.duration=s->get("duration",MPV_FORMAT_DOUBLE,0.);
    result.paused=s->get("pause",MPV_FORMAT_FLAG,1);
    result.ended=s->get("eof-reached",MPV_FORMAT_FLAG,0);
    result.seeking=s->get("seeking",MPV_FORMAT_FLAG,0);
    return result;
}
long hs_play(Source* s,int play){
    int paused=!play;
    return mpv_set_property(s->player,"pause",MPV_FORMAT_FLAG,&paused)<0?E_FAIL:S_OK;
}
long hs_seek(Source* s,double pos){
    if(mpv_set_property(s->player,"time-pos",MPV_FORMAT_DOUBLE,&pos)<0)return E_FAIL;
    s->decoded=0;return S_OK;
}
long hs_audio(Source* s,double volume,double rate,int muted,const wchar_t* endpoint){
    if(!s->player)return S_OK;
    if(endpoint){
        auto uid=utf8(endpoint);
        if(uid!=s->endpoint){
            std::string output=uid.empty()?"auto":"wasapi/"+uid;
            if(mpv_set_property_string(s->player,"audio-device",output.c_str())<0)return E_FAIL;
            s->endpoint=uid;
        }
    }
    if(s->lastVolume!=volume){
        double percent=volume*100;
        if(mpv_set_property(s->player,"volume",MPV_FORMAT_DOUBLE,&percent)<0)return E_FAIL;
        s->lastVolume=volume;
    }
    if(s->lastRate!=rate){
        if(mpv_set_property(s->player,"speed",MPV_FORMAT_DOUBLE,&rate)<0)return E_FAIL;
        s->lastRate=rate;
    }
    if(s->muted!=muted){
        if(mpv_set_property(s->player,"mute",MPV_FORMAT_FLAG,&muted)<0)return E_FAIL;
        s->muted=muted;
    }
    return S_OK;
}
long hs_output(Engine* e, int x, int y, unsigned w, unsigned h) { return e->output(x,y,w,h); }
long hs_render(Engine* e, Source* a, Source* b, const Params* p, unsigned w, unsigned h, int redraw) {
    if (e->scene.width!=w || e->scene.height!=h) {
        CHECK(e->make_surface(e->scene,w,h));
        redraw = 1;
    }
    if (redraw) {
        e->draw(e->scene, a ? a->frame.resource.Get() : nullptr, b ? b->frame.resource.Get() : nullptr, *p);
    }
    return e->present();
}
long hs_monitor(Engine* e, unsigned char* bgra, unsigned w, unsigned h) {
    return e->monitor_frame(bgra,w,h);
}
unsigned hs_devices(Engine* e) {
    if (!e->endpoints && FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_INPROC_SERVER,
                         IID_PPV_ARGS(&e->endpoints)))) return 0;
    e->devices.Reset();
    if (FAILED(e->endpoints->EnumAudioEndpoints(eRender,DEVICE_STATE_ACTIVE,&e->devices))) return 0;
    UINT count = 0;
    e->devices->GetCount(&count);
    return count;
}
long hs_device(Engine* e, unsigned i, wchar_t* id, wchar_t* name, unsigned size) {
    if (!e->devices || !size) return E_INVALIDARG;
    ComPtr<IMMDevice> endpoint;
    CHECK(e->devices->Item(i,&endpoint));
    LPWSTR value = nullptr;
    CHECK(endpoint->GetId(&value));
    wcsncpy_s(id,size,value,_TRUNCATE);
    CoTaskMemFree(value);
    ComPtr<IPropertyStore> store;
    CHECK(endpoint->OpenPropertyStore(STGM_READ,&store));
    PROPVARIANT prop = {};
    HRESULT hr = store->GetValue(PKEY_Device_FriendlyName,&prop);
    if (SUCCEEDED(hr) && prop.vt==VT_LPWSTR) wcsncpy_s(name,size,prop.pwszVal,_TRUNCATE);
    PropVariantClear(&prop);
    return hr;
}
}
