#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
using Socket=SOCKET;
static constexpr Socket invalid=INVALID_SOCKET;
#else
#include <arpa/inet.h>
#include <sys/socket.h>
#include <unistd.h>
using Socket=int;
static constexpr Socket invalid=-1;
#endif
#include "client.hpp"
#include <array>

namespace urbai {
namespace {
struct Handle {
    Socket fd;
    ~Handle() {
        if (fd==invalid) return;
#ifdef _WIN32
        closesocket(fd);
#else
        close(fd);
#endif
    }
};
bool readable(Socket fd) {
    fd_set set;
    FD_ZERO(&set);
    FD_SET(fd,&set);
    timeval wait{0,200000};
    return select(static_cast<int>(fd+1),&set,nullptr,nullptr,&wait)>0;
}
}

string receiveCode(const System& io, std::atomic_bool& stop, std::function<string(string)> build) {
#ifdef _WIN32
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2,2),&data)) throw Failure{"callback"};
    struct Cleanup { ~Cleanup(){ WSACleanup(); } } cleanup;
#endif
    Handle server{socket(AF_INET,SOCK_STREAM,0)};
    sockaddr_in addr{};
    addr.sin_family=AF_INET;
    addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
#ifdef _WIN32
    int len=sizeof(addr);
#else
    socklen_t len=sizeof(addr);
    if (server.fd>=FD_SETSIZE) throw Failure{"callback"};
#endif
    if (server.fd==invalid || bind(server.fd,reinterpret_cast<sockaddr*>(&addr),len) ||
        getsockname(server.fd,reinterpret_cast<sockaddr*>(&addr),&len) || listen(server.fd,4))
        throw Failure{"callback"};
    string host="127.0.0.1:"+std::to_string(ntohs(addr.sin_port));
    string url=build("http://"+host+"/callback");
    if (stop) throw Failure{"cancel"};
    io.open(url);
    auto end=std::chrono::steady_clock::now()+std::chrono::minutes(3);
    while (!stop && std::chrono::steady_clock::now()<end) {
        if (!readable(server.fd)) continue;
        Handle peer{accept(server.fd,nullptr,nullptr)};
        if (peer.fd==invalid) continue;
#ifndef _WIN32
        if(peer.fd>=FD_SETSIZE) continue;
        int on=1;
        setsockopt(peer.fd,SOL_SOCKET,SO_NOSIGPIPE,&on,sizeof(on));
#endif
        string header;
        std::array<char,2048> buf{};
        while (!stop && header.size()<8192 && header.find("\r\n\r\n")==string::npos &&
               std::chrono::steady_clock::now()<end && readable(peer.fd)) {
            auto size=recv(peer.fd,buf.data(),static_cast<int>(buf.size()),0);
            if (size<=0) break;
            header.append(buf.data(),size);
        }
        const string prefix="GET /callback?";
        auto pos=header.find(" HTTP/");
        if (stop || header.rfind(prefix,0)!=0 || pos==string::npos ||
            header.find("\r\nHost: "+host+"\r\n")==string::npos) continue;
        const string reply="HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\n"
            "Cache-Control: no-store\r\nConnection: close\r\n\r\nVuelve a Archicad para comprobar la conexión con Urbai.";
        send(peer.fd,reply.data(),static_cast<int>(reply.size()),0);
        return header.substr(prefix.size(),pos-prefix.size());
    }
    throw Failure{stop?"cancel":"timeout"};
}
}
