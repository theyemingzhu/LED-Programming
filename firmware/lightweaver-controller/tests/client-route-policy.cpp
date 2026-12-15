// Host driver: prints 1/0 for "METHOD URI" lines from clientHttpRouteAllowed.
#include <iostream>
#include <string>
#include "LightweaverClientPolicy.h"
int main() {
  std::string m, u;
  while (std::cin >> m >> u) std::cout << (clientHttpRouteAllowed(m.c_str(), u.c_str()) ? 1 : 0) << "\n";
}
