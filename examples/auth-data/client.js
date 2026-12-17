// Example wiring for an app that already installs @supabase/supabase-js v2.
// Configure VUNDEKA_SUPABASE_URL and VUNDEKA_SUPABASE_PUBLISHABLE_KEY through
// your app's environment system; never put service_role/secret keys in a browser.
import { createClient } from '@supabase/supabase-js';
import { createAuthClient } from '../../packages/auth/index.js';
import { createDataClient } from '../../packages/data/index.js';
import { createSupabaseAdapter, createSupabaseAuthProvider } from '../../packages/supabase/index.js';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
);

export const auth = createAuthClient(createSupabaseAuthProvider(supabase));
export const db = createDataClient(createSupabaseAdapter(supabase));

// Initialize once near application startup and subscribe to auth changes.
await auth.initialize();
export const authSubscription = auth.onAuthStateChange((event, session) => {
  // Update UI state only. Do not treat browser state as an authorization decision.
  console.info('Authentication state changed:', event, Boolean(session));
});

export async function loadMyProfile() {
  const user = await auth.getUser(); // Supabase verifies this identity with Auth.
  if (!user) return null;
  const result = await db.table('profiles').findOne([
    { column: 'user_id', operator: 'eq', value: user.id }
  ]);
  return result.data;
}

export async function updateMyDisplayName(displayName) {
  const user = await auth.getUser();
  if (!user) throw new Error('Sign in before updating your profile');
  return db.table('profiles').update({ display_name: displayName }, {
    filters: [{ column: 'user_id', operator: 'eq', value: user.id }]
  });
}

export async function signOut() {
  await auth.signOut({ scope: 'local' });
}

// Call auth.dispose() and authSubscription.unsubscribe() when your app is torn down.
