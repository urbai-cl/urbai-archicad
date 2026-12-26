#pragma once
#include <map>
#include <optional>
#include <array>
#include <vector>
#include <string>

namespace urbai {
struct Range { int low=0, high=0, valid=0; };
struct Group {
    unsigned count=0;
    std::map<std::string,Range> dimensions;
    void add(const char* name, double metres);
};
using Ring = std::vector<std::array<long long,2>>;
struct SlabOutline {
    short floor;
    std::vector<Ring> rings;
    std::optional<double> top{};
};
struct Summary {
    std::map<short,double> elevations;
    std::vector<SlabOutline> outlines;

    int levels=0, skipped=0;
    double latitude=0, longitude=0;
    std::string address, metadata, sourceStamp;
    bool demo=false;
    std::map<std::string,Group> groups;
    std::map<std::string,long long> stats;
    std::string json() const;
};
}
