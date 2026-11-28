import math
import re


def positive(value, maximum, feet=False):
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(m|metres?|meters?|ft|')?\s*", str(value), re.I)
    if not match:
        return None
    unit = (match[2] or '').lower()
    if unit and not feet:
        return None
    number = float(match[1]) * (0.3048 if unit in ('ft', "'") else 1)
    return number if math.isfinite(number) and 0 < number <= maximum else None


def assign_height(properties, floor_height=3, fallback_height=6, maximum=300):
    height = positive(properties.get('height'), maximum, feet=True)
    if height is not None:
        return height, 'measured'
    levels = positive(properties.get('building:levels'), maximum / floor_height)
    if levels is not None:
        return levels * floor_height, 'levels'
    return fallback_height, 'fallback'
