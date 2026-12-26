#include "APIEnvir.h"
#include "ACAPinc.h"
#include "DGModule.hpp"
#include "DGBrowser.hpp"
#include "Panel.hpp"
#include "worker.hpp"
#include "Model.hpp"
#include <memory>

namespace {
const GS::Guid guid ("{67C54B0F-5EA1-4F15-B2F9-90A525BC1394}");
constexpr short menu = 32500, analysisMenu = 32501;
class Chat final : public DG::Palette, public DG::PanelObserver {
    DG::Browser view;
    bool openAnalysis=false;
public:
    Chat() : DG::Palette(ACAPI_GetOwnResModule(), 32500, ACAPI_GetOwnResModule(), guid),
             view(GetReference(), 1) {
        Attach(*this);
        BeginEventProcessing();
        view.SetContextMenuMode(DG::BrowserBase::ContextMenuMode::Disabled);
        view.LoadHTML(GS::UniString(reinterpret_cast<const char*>(PanelHtml), CC_UTF8));
        auto* bridge = new JS::Object("Urbai");
        bridge->AddItem(new JS::Function("Start", [](GS::Ref<JS::Base> input) -> GS::Ref<JS::Base> {
            auto value = GS::DynamicCast<JS::Value>(input);
            bool ok = value != nullptr && value->GetType() == JS::Value::STRING &&
                urbai::start(value->GetString().ToCStr(0, MaxUSize, CC_UTF8).Get());
            return new JS::Value(ok);
        }));
        bridge->AddItem(new JS::Function("Poll", [](GS::Ref<JS::Base>) -> GS::Ref<JS::Base> {
            return new JS::Value(GS::UniString(urbai::poll(), CC_UTF8));
        }));
        bridge->AddItem(new JS::Function("Cancel", [](GS::Ref<JS::Base>) -> GS::Ref<JS::Base> {
            urbai::cancel();
            return new JS::Value(true);
        }));
        bridge->AddItem(new JS::Function("AnalysisRequested", [this](GS::Ref<JS::Base>) -> GS::Ref<JS::Base> {
            return new JS::Value(openAnalysis);
        }));
        bridge->AddItem(new JS::Function("Model", [](GS::Ref<JS::Base> input) -> GS::Ref<JS::Base> {
            auto mode=GS::DynamicCast<JS::Value>(input);
            if(mode && mode->GetType()==JS::Value::STRING) {
                const auto scope=mode->GetString();
                if(scope=="selection" || scope=="project" || scope=="analysis") {
                    try {
                        auto summary=ReadModel(scope=="selection",scope=="analysis");
                        return new JS::Value(GS::UniString(summary.c_str(), CC_UTF8));
                    } catch (...) {}
                }
            }
            return new JS::Value(GS::UniString(R"({"error":"read"})"));
        }));
        bridge->AddItem(new JS::Function("SaveAddress", [](GS::Ref<JS::Base> input) -> GS::Ref<JS::Base> {
            auto value=GS::DynamicCast<JS::Value>(input);
            bool saved=false;
            if(value && value->GetType()==JS::Value::STRING)try{
                saved=SaveProjectAddress(value->GetString().ToCStr(0,MaxUSize,CC_UTF8).Get());
            }catch(...){}
            return new JS::Value(saved);
        }));
        bridge->AddItem(new JS::Function("Geometry", [](GS::Ref<JS::Base>) -> GS::Ref<JS::Base> {
            auto error=StartGeometry();
            return new JS::Value(GS::UniString(error.c_str(),CC_UTF8));
        }));
        bridge->AddItem(new JS::Function("Locate", [](GS::Ref<JS::Base> input) -> GS::Ref<JS::Base> {
            auto value=GS::DynamicCast<JS::Value>(input);
            if(value && value->GetType()==JS::Value::STRING)try{
                return new JS::Value(GS::UniString(LocateElements(value->GetString().ToCStr(0,MaxUSize,CC_UTF8).Get())));
            }catch(...){}
            return new JS::Value(GS::UniString("error"));
        }));
        view.RegisterAsynchJSObject(bridge);
        view.DisableNavigation(true);
    }
    void OpenMode(bool analysis) {
        openAnalysis=analysis;
        Show();
        BringToFront();
        Activate();
        view.SetFocus();
        view.ExecuteJS(analysis ? "window.dispatchEvent(new Event('urbai-analysis'))" :
                                  "window.dispatchEvent(new Event('urbai-chat'))");
    }
    void ClearProject() { openAnalysis=false; view.ExecuteJS("window.dispatchEvent(new Event('urbai-project-change'))"); }
    ~Chat() override { Detach(*this); EndEventProcessing(); }
    void PanelResized(const DG::PanelResizeEvent& e) override {
        BeginMoveResizeItems();
        view.Resize(e.GetHorizontalChange(), e.GetVerticalChange());
        EndMoveResizeItems();
    }
    void PanelCloseRequested(const DG::PanelCloseRequestEvent&, bool* accepted) override {
        Hide();
        *accepted = true;
    }
};
std::unique_ptr<Chat> chat;
GSErrCode projectChanged(API_NotifyEventID, Int32) {
    ResetIfcLink();
    if(chat) chat->ClearProject();
    return NoError;
}
void show() {
    if (!chat) {
        chat = std::make_unique<Chat>();
        ACAPI_KeepInMemory(true);
    }
    chat->Show();
}
GSErrCode command(const API_MenuParams* params) {
    if(!chat) show();
    chat->OpenMode(params->menuItemRef.menuResID==analysisMenu);
    return NoError;
}
GSErrCode control(Int32, API_PaletteMessageID msg, GS::IntPtr param) {
    static bool restore = false;
    switch(msg) {
        case APIPalMsg_OpenPalette: show(); break;
        case APIPalMsg_ClosePalette: restore = false; if(chat) chat->Hide(); break;
        case APIPalMsg_HidePalette_Begin:
            restore = chat && chat->IsVisible();
            if (restore) chat->Hide();
            break;
        case APIPalMsg_HidePalette_End: if (restore && chat) chat->Show(); restore = false; break;
        case APIPalMsg_DisableItems_Begin: if(chat) chat->DisableItems(); break;
        case APIPalMsg_DisableItems_End: if(chat) chat->EnableItems(); break;
        case APIPalMsg_IsPaletteVisible: if(param) *reinterpret_cast<bool*>(param) = chat && chat->IsVisible(); break;
        default: break;
    }
    return NoError;
}
}
API_AddonType CheckEnvironment(API_EnvirParams* env) {
    RSGetIndString(&env->addOnInfo.name, 32000, 1, ACAPI_GetOwnResModule());
    RSGetIndString(&env->addOnInfo.description, 32000, 2, ACAPI_GetOwnResModule());
    return APIAddon_Preload;
}
GSErrCode RegisterInterface() {
    auto error=ACAPI_MenuItem_RegisterMenu(menu,0,MenuCode_UserDef,MenuFlag_Default);
    if(error!=NoError) return error;
    return ACAPI_MenuItem_RegisterMenu(analysisMenu,0,MenuCode_UserDef,MenuFlag_Default);
}
GSErrCode Initialize() {
    auto error = ACAPI_MenuItem_InstallMenuHandler(menu, command);
    if(error != NoError) return error;
    error=ACAPI_MenuItem_InstallMenuHandler(analysisMenu,command);
    if(error!=NoError) return error;
    error=ACAPI_ProjectOperation_CatchProjectEvent(APINotify_Close | APINotify_Open | APINotify_New | APINotify_NewAndReset, projectChanged);
    if(error!=NoError) return error;
    return ACAPI_RegisterModelessWindow(GS::CalculateHashValue(guid), control,
        API_PalEnabled_FloorPlan | API_PalEnabled_Section | API_PalEnabled_Elevation |
        API_PalEnabled_InteriorElevation | API_PalEnabled_3D | API_PalEnabled_Detail |
        API_PalEnabled_Worksheet | API_PalEnabled_Layout | API_PalEnabled_DocumentFrom3D, GSGuid2APIGuid(guid));
}
GSErrCode FreeData() { chat.reset(); urbai::shutdown(); return NoError; }
