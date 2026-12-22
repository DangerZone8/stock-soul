import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { isSupabaseConfigured } from "./integrations/supabase/client";
import "./index.css";

createRoot(document.getElementById("root")!).render(isSupabaseConfigured ? <App /> : (
  <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
    <div className="glass-card p-6 max-w-md">
      <h1 className="text-xl font-semibold mb-2">Connect Supabase</h1>
      <p className="text-sm text-muted-foreground">Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in your deployment environment, then rebuild.</p>
    </div>
  </main>
));
