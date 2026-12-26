import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const clientId =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  "732129489148-pnnkcc646lv77ghnsa42pgcgs972u6r2.apps.googleusercontent.com";

function App() {
  return (
    <main style={{ fontFamily: "sans-serif", padding: 24 }}>
      <h1>ZivkoShop</h1>
      <p>Continue with Google Client ID loaded: {clientId.slice(0, 20)}...</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
