// Verification stays local: accidental live provider requests must fail.
process.env.DATABASE_FILE = ':memory:';
process.env.PROVIDER_KEYS_FILE = '/tmp/byteport-pipeline-offline-no-provider-keys.json';
globalThis.fetch = async () => { throw new Error('Live network disabled during offline regression verification'); };
