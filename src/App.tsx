import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import Index from "./pages/Index.tsx";

const DreamGirl = lazy(() => import("./pages/DreamGirl.tsx"));
const LiveMarket = lazy(() => import("./pages/LiveMarket.tsx"));
const StockInvestor = lazy(() => import("./pages/StockInvestor.tsx"));
const ForexInvestor = lazy(() => import("./pages/ForexInvestor.tsx"));
const CopyTrading = lazy(() => import("./pages/CopyTrading.tsx"));
const Auth = lazy(() => import("./pages/Auth.tsx"));
const ResetPassword = lazy(() => import("./pages/ResetPassword.tsx"));
const NotFound = lazy(() => import("./pages/NotFound.tsx"));

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <BrowserRouter>
        <AuthProvider>
          <Suspense fallback={<div className="min-h-screen bg-background" aria-label="Loading page" />}>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/dream-girl" element={<DreamGirl />} />
            <Route path="/live" element={<LiveMarket />} />
            <Route path="/investor" element={<StockInvestor />} />
            <Route path="/forex" element={<ForexInvestor />} />
            <Route path="/copy" element={<CopyTrading />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
