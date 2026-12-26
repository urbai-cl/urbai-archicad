#include "services.hpp"
#include <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <curl/curl.h>
#include <spawn.h>
#include <sys/wait.h>
#include <crt_externs.h>

namespace urbai {
namespace {
template<typename T> struct Owned {
    T value;
    ~Owned(){ if(value) CFRelease(value); }
};
struct Vault {
    Owned<CFMutableDictionaryRef> query{CFDictionaryCreateMutable(nullptr,0,
        &kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks)};
    Vault() {
        CFDictionarySetValue(query.value,kSecClass,kSecClassGenericPassword);
        CFDictionarySetValue(query.value,kSecAttrService,CFSTR("cl.urbai.archicad"));
        CFDictionarySetValue(query.value,kSecAttrAccount,CFSTR("oauth"));
    }
    string read() {
        CFDictionarySetValue(query.value,kSecReturnData,kCFBooleanTrue);
        CFTypeRef value=nullptr;
        auto status=SecItemCopyMatching(query.value,&value);
        Owned<CFTypeRef> owner{value};
        if (status==errSecItemNotFound) return {};
        if (status!=errSecSuccess) throw Failure{"vault"};
        auto bytes=static_cast<CFDataRef>(value);
        return string(reinterpret_cast<const char*>(CFDataGetBytePtr(bytes)),CFDataGetLength(bytes));
    }
    void save(const string& s) {
        if(s.empty()) {
            auto status=SecItemDelete(query.value);
            if(status!=errSecSuccess && status!=errSecItemNotFound) throw Failure{"vault"};
            return;
        }
        Owned<CFDataRef> value{CFDataCreate(nullptr,reinterpret_cast<const UInt8*>(s.data()),s.size())};
        Owned<CFMutableDictionaryRef> update{CFDictionaryCreateMutable(nullptr,0,
            &kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks)};
        CFDictionarySetValue(update.value,kSecValueData,value.value);
        auto status=SecItemUpdate(query.value,update.value);
        if(status==errSecItemNotFound) {
            CFDictionarySetValue(query.value,kSecValueData,value.value);
            status=SecItemAdd(query.value,nullptr);
        }
        if(status!=errSecSuccess) throw Failure{"vault"};
    }
};
void launch(string url) {
    if (!url.starts_with(string(origin)+"/")) throw Failure{"browser"};
    char executable[]="/usr/bin/open";
    char* args[]={executable,url.data(),nullptr};
    pid_t pid;
    if(posix_spawn(&pid,executable,nullptr,nullptr,args,*_NSGetEnviron())) throw Failure{"browser"};
    int status=0;
    if(waitpid(pid,&status,0)<0 || !WIFEXITED(status) || WEXITSTATUS(status)!=0) throw Failure{"browser"};
}
size_t append(char* data,size_t size,size_t count,void* ctx) noexcept {
    auto& body=*static_cast<string*>(ctx);
    if (size*count+body.size()>4*1024*1024) return 0;
    try { body.append(data,size*count); return size*count; } catch (...) { return 0; }
}
int progress(void* ctx,curl_off_t,curl_off_t,curl_off_t,curl_off_t) {
    return static_cast<std::atomic_bool*>(ctx)->load()?1:0;
}
Response request(string path,string payload,string token,string version,std::atomic_bool& stop) {
    std::unique_ptr<CURL,decltype(&curl_easy_cleanup)> c(curl_easy_init(),curl_easy_cleanup);
    if (!c) throw Failure{"network"};
    auto* h=c.get();
    string url=string(origin)+path,body;
    curl_slist* headers=nullptr;
    auto add=[&](string header){ headers=curl_slist_append(headers,header.c_str()); };
    add("Content-Type: application/json");
    add("Accept: application/json, text/event-stream");
    if (!token.empty()) add("Authorization: Bearer "+token);
    if (!version.empty()) add("MCP-Protocol-Version: "+version);
    std::unique_ptr<curl_slist,decltype(&curl_slist_free_all)> owner(headers,curl_slist_free_all);
    curl_easy_setopt(h,CURLOPT_URL,url.c_str());
    curl_easy_setopt(h,CURLOPT_HTTPHEADER,headers);
    curl_easy_setopt(h,CURLOPT_POSTFIELDS,payload.c_str());
    curl_easy_setopt(h,CURLOPT_CONNECTTIMEOUT,10L);
    curl_easy_setopt(h,CURLOPT_TIMEOUT,path=="/api/mcp/archicad"?135L:70L);
    curl_easy_setopt(h,CURLOPT_NOSIGNAL,1L);
    curl_easy_setopt(h,CURLOPT_WRITEFUNCTION,append);
    curl_easy_setopt(h,CURLOPT_WRITEDATA,&body);
    curl_easy_setopt(h,CURLOPT_XFERINFOFUNCTION,progress);
    curl_easy_setopt(h,CURLOPT_XFERINFODATA,&stop);
    curl_easy_setopt(h,CURLOPT_NOPROGRESS,0L);
    if (curl_easy_perform(h)!=CURLE_OK) throw Failure{stop?"cancel":"network"};
    long status=0;
    curl_easy_getinfo(h,CURLINFO_RESPONSE_CODE,&status);
    return {static_cast<int>(status),std::move(body)};
}
}
System systemServices(std::atomic_bool& stop) {
    return {
        [&stop](string path,string payload,string token,string version){return request(path,payload,token,version,stop);},
        launch, []{return Vault{}.read();}, [](string data){Vault{}.save(data);},
        []{Bytes data{}; if(SecRandomCopyBytes(kSecRandomDefault,data.size(),data.data())) throw Failure{"auth"};
           return base64url(data);},
        [](string s){Bytes hash{}; CC_SHA256(s.data(),static_cast<CC_LONG>(s.size()),hash.data()); return base64url(hash);},
        callback(stop,launch)
    };
}
}
