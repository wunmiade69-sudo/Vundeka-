// DEMO ONLY: this in-memory provider is for local compiler/runtime testing.
// Replace it with a real server-verified AuthProvider and authorized DataAdapter.
let demoSession = null;

const authProvider = {
  async getSession() {
    return demoSession;
  },
  async signIn(credentials) {
    if (!credentials?.email || !credentials?.password) throw new Error('Enter an email and password');
    demoSession = {
      accessToken: 'demo-only-not-a-real-token',
      user: { id: 'demo-user', email: String(credentials.email) }
    };
    return demoSession;
  },
  async signOut() {
    demoSession = null;
  },
  async getUser() {
    return demoSession?.user ?? null;
  }
};

const records = [{ id: 'demo-profile', user_id: 'demo-user', display_name: 'Demo profile' }];
const ok = data => ({ data, count: Array.isArray(data) ? data.length : data ? 1 : 0, status: 200 });
const dataAdapter = {
  provider: 'demo-memory-only',
  data: {
    async select(table) { return ok(table === 'profiles' ? records : []); },
    async insert(table, values) { const rows = Array.isArray(values) ? values : [values]; return ok(rows.map(row => ({ ...row, table }))); },
    async update(table, values) { return ok({ table, ...values }); },
    async remove() { return ok([]); },
    async upsert(table, values) { return ok({ table, values }); }
  }
};

globalThis.VUNDEKA_CONFIG = {
  ...(globalThis.VUNDEKA_CONFIG || {}),
  authProvider,
  dataAdapter
};

await import('./main.js');
