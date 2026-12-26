#include "services.hpp"
#include <windows.h>
#include <wincred.h>
#include <shellapi.h>
#include <winhttp.h>
#include <bcrypt.h>

namespace urbai {
namespace {
constexpr wchar_t key[]=L"Urbai.Archicad.OAuth";
string readCredential() {
    PCREDENTIALW cred=nullptr;
    if(!CredReadW(key,CRED_TYPE_GENERIC,0,&cred)) {
        if(GetLastError()==ERROR_NOT_FOUND) return {};
        throw Failure{"vault"};
    }
    string value(reinterpret_cast<char*>(cred->CredentialBlob),cred->CredentialBlobSize);
    CredFree(cred);
    return value;
}
void store(const string& value) {
    if(value.empty()) {
        if(!CredDeleteW(key,CRED_TYPE_GENERIC,0) && GetLastError()!=ERROR_NOT_FOUND) throw Failure{"vault"};
        return;
    }
    CREDENTIALW cred{};
    cred.Type=CRED_TYPE_GENERIC;
    cred.TargetName=const_cast<wchar_t*>(key);
    cred.CredentialBlob=reinterpret_cast<BYTE*>(const_cast<char*>(value.data()));
    cred.CredentialBlobSize=static_cast<DWORD>(value.size());
    cred.Persist=CRED_PERSIST_LOCAL_MACHINE;
    if(!CredWriteW(&cred,0)) throw Failure{"vault"};
}
void launch(string url) {
    if(!url.starts_with(string(origin)+"/")) throw Failure{"browser"};
    std::wstring wide(url.begin(),url.end());
    if(reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr,L"open",wide.c_str(),nullptr,nullptr,SW_SHOWNORMAL))<=32)
        throw Failure{"browser"};
}
struct Http {
    HINTERNET h;
    explicit Http(HINTERNET ptr):h(ptr) { if(!h) throw Failure{"network"}; }
    ~Http(){ WinHttpCloseHandle(h); }
};
Response post(string path,string payload,string token,string version,std::atomic_bool& stop) {
    Http session(WinHttpOpen(L"UrbaiArchicad/0.1",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,nullptr,nullptr,0));
    WinHttpSetTimeouts(session.h,8000,10000,15000,path=="/api/mcp/archicad"?135000:70000);
    Http connection(WinHttpConnect(session.h,L"www.urbai.cl",INTERNET_DEFAULT_HTTPS_PORT,0));
    std::wstring endpoint(path.begin(),path.end());
    Http req(WinHttpOpenRequest(connection.h,L"POST",endpoint.c_str(),nullptr,nullptr,nullptr,WINHTTP_FLAG_SECURE));
    DWORD policy=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    if(!WinHttpSetOption(req.h,WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy))) throw Failure{"network"};
    string headers="Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\n";
    if(!token.empty()) headers+="Authorization: Bearer "+token+"\r\n";
    if(!version.empty()) headers+="MCP-Protocol-Version: "+version+"\r\n";
    std::wstring wide(headers.begin(),headers.end());
    DWORD size=static_cast<DWORD>(payload.size());
    if(stop || !WinHttpSendRequest(req.h,wide.c_str(),static_cast<DWORD>(wide.size()),payload.data(),size,size,0)
       || !WinHttpReceiveResponse(req.h,nullptr)) throw Failure{"network"};
    DWORD status=0, length=sizeof(status);
    if(!WinHttpQueryHeaders(req.h,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
        nullptr,&status,&length,nullptr)) throw Failure{"network"};
    string body;
    char buf[8192];
    for(;;) {
        DWORD n=0;
        if(stop || !WinHttpReadData(req.h,buf,sizeof(buf),&n)) throw Failure{"network"};
        if(!n) break;
        if(body.size()+n>4*1024*1024) throw Failure{"protocol"};
        body.append(buf,n);
    }
    return {static_cast<int>(status),std::move(body)};
}
}
System systemServices(std::atomic_bool& stop) {
    return {
        [&stop](string path,string payload,string token,string version){ return post(path,payload,token,version,stop); },
        launch,readCredential,store,
        []{Bytes bytes{}; if(BCryptGenRandom(nullptr,bytes.data(),32,BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0)
              throw Failure{"auth"}; return base64url(bytes);},
        [](string s){Bytes digest{}; if(BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,
              reinterpret_cast<PUCHAR>(s.data()),static_cast<ULONG>(s.size()),digest.data(),32)<0)
              throw Failure{"auth"}; return base64url(digest);},
        callback(stop,launch)
    };
}
}
