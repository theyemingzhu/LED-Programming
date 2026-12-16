#pragma once
#include <cstddef>
#include <cstring>
inline int mbedtls_base64_decode(unsigned char* out, size_t room, size_t* written,
                                 const unsigned char* text, size_t length) {
  static const char set[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  *written = 0;
  if (length % 4) return -1;
  unsigned buffer = 0; int bits = 0;
  for (size_t i = 0; i < length && text[i] != '='; i++) {
    const char* at = std::strchr(set, text[i]);
    if (!at || !*at) return -1;
    buffer = (buffer << 6) | unsigned(at - set);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (*written >= room) return -2;
      out[(*written)++] = static_cast<unsigned char>(buffer >> bits);
    }
  }
  return 0;
}
