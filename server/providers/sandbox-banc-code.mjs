// Sélection de session réservée au banc P11 : aucun réglage persistant ni setup.
export function argumentsSandboxBanc({ env = process.env, plateforme = process.platform } = {}) {
  if (env.JACQUARD_BANC_11 !== '1' || !env.JACQUARD_TEST_DIR || !env.JACQUARD_BANC_WINDOWS_SANDBOX) return [];
  if (plateforme !== 'win32' || env.JACQUARD_BANC_WINDOWS_SANDBOX !== 'mxc') {
    throw new Error('Le banc Windows accepte uniquement le sandbox officiel MXC sur Windows.');
  }
  return ['-c', 'windows.sandbox="mxc"'];
}
