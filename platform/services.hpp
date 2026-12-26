#pragma once
#include "client.hpp"
#include <array>

namespace urbai {
using Bytes = std::array<unsigned char,32>;
inline string base64url(const Bytes& bytes) {
    constexpr const char* alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    string text;
    unsigned buffer=0, bits=0;
    for (auto byte:bytes) {
        buffer=(buffer<<8)|byte;
        bits+=8;
        while(bits>=6) {
            bits-=6;
            text+=alphabet[(buffer>>bits)&63];
        }
    }
    if(bits) text+=alphabet[(buffer<<(6-bits))&63];
    return text;
}
inline auto callback(std::atomic_bool& stop, std::function<void(string)> open) {
    return [&stop,open](std::function<string(string)> build) {
        System io;
        io.open=open;
        return receiveCode(io,stop,build);
    };
}
}
