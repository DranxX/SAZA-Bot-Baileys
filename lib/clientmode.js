// Session platform gate. The device class is fixed at link time, so this is
// read once at boot and used by the menu and RVO-style plugins.

export const CLIENT_WEB = 'web';
export const CLIENT_ANDROID = 'android';
export const CLIENT_SMB_ANDROID = 'smb_android';

export const RVO_HIDDEN_REPLY =
  'Fitur ini cuma aktif kalau session terdaftar sebagai Android. Session sekarang web-class — hapus session dan pair ulang dengan pairClient=android.';

let current = CLIENT_WEB;

export function setClientMode(value) {
  if (value === CLIENT_ANDROID) current = CLIENT_ANDROID;
  else if (value === CLIENT_SMB_ANDROID) current = CLIENT_SMB_ANDROID;
  else current = CLIENT_WEB;
  return current;
}

export function getClientMode() {
  return current;
}

// WhatsApp only sends view-once media to phone-class companions.
export function rvoAvailable() {
  return current !== CLIENT_WEB;
}
