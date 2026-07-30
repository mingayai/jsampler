export const KEY_ROWS = Object.freeze([
  Object.freeze('qwertyuiop[]'.split('')),
  Object.freeze("asdfghjkl;'".split(''))
]);

export const KEY_MAP = Object.freeze(KEY_ROWS.flat());
export const SLICES_PER_BANK = KEY_MAP.length;

export function bankCount(sliceCount) {
  return Math.max(1, Math.ceil(sliceCount / SLICES_PER_BANK));
}

export function sliceForKey(key, bank, sliceCount) {
  const keyIndex = KEY_MAP.indexOf(String(key).toLowerCase());
  if (keyIndex < 0) return -1;
  const sliceIndex = bank * SLICES_PER_BANK + keyIndex;
  return sliceIndex < sliceCount ? sliceIndex : -1;
}

export function isEditableTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  if (
    target.closest(
      'textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'
    )
  ) {
    return true;
  }
  const input = target.closest('input');
  if (!input) return false;
  return !['button', 'checkbox', 'file', 'radio', 'range', 'reset', 'submit'].includes(
    String(input.type).toLowerCase()
  );
}
