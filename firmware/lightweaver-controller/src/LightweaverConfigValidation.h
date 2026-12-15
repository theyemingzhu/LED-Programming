#pragma once

#include <cmath>
#include <cstring>

enum class ConfigNumberValidation {
  MISSING,
  VALID,
  INVALID_TYPE,
  NON_FINITE,
  BELOW_MINIMUM,
  ABOVE_MAXIMUM,
};

template <typename Number>
inline ConfigNumberValidation validateOptionalConfigNumber(
    bool present,
    bool numeric,
    Number value,
    float minimum,
    float maximum) {
  if (!present) return ConfigNumberValidation::MISSING;
  if (!numeric) return ConfigNumberValidation::INVALID_TYPE;
  const float numericValue = static_cast<float>(value);
  if (!std::isfinite(numericValue)) return ConfigNumberValidation::NON_FINITE;
  if (numericValue < minimum) return ConfigNumberValidation::BELOW_MINIMUM;
  if (numericValue > maximum) return ConfigNumberValidation::ABOVE_MAXIMUM;
  return ConfigNumberValidation::VALID;
}

// The six orders the output pipeline knows how to apply. Exact, upper-case
// match: the stored string is compared exactly when the card computes its
// colour-order code, so a lower-case or padded value would silently fall
// through to RGB passthrough and show the wrong colours.
inline bool isKnownLedColorOrderName(const char* order) {
  if (order == nullptr) return false;
  static const char* const kOrders[] = {"RGB", "GRB", "BRG", "BGR", "RBG", "GBR"};
  for (const char* known : kOrders) {
    if (std::strcmp(order, known) == 0) return true;
  }
  return false;
}
