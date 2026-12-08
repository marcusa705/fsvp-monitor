/** Typed environment access. Server-only values never reach the browser bundle. */
const required = (name: string, v: string | undefined) => {
  if (!v) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return v;
};

export const publicEnv = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  appName: process.env.NEXT_PUBLIC_APP_NAME ?? "Vettly",
};

export const hasServiceRole = () => !!process.env.SUPABASE_SERVICE_ROLE_KEY;

export const serverEnv = {
  serviceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
  appUrl: () => process.env.APP_URL ?? "http://localhost:3000",
  fda: () => ({
    FDA_DD_USER: process.env.FDA_DD_USER,
    FDA_DD_KEY: process.env.FDA_DD_KEY,
    OPENFDA_API_KEY: process.env.OPENFDA_API_KEY,
    FDA_DATA_MODE: process.env.FDA_DATA_MODE,
  }),
  ai: () => ({ OPENAI_API_KEY: process.env.OPENAI_API_KEY, OPENAI_MODEL: process.env.OPENAI_MODEL, EXTRACTION_MODE: process.env.EXTRACTION_MODE }),
};
