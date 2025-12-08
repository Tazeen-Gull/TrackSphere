// src/App.js
import React, { useState } from "react";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import Header from "./components/Header";
import Footer from "./components/Footer";

import HomePage from "./pages/HomePage";
import AboutPage from "./pages/AboutPage";
import AssetsPage from "./pages/AssetsPage";
import AddAssetPage from "./pages/AddAssetPage";
import DashboardPage from "./pages/DashboardPage";
import GitHubSearchPage from "./pages/GitHubSearchPage";
import LoginPage from "./pages/LoginPage";
import ContactPage from "./pages/ContactPage";

import content from "./data/content.json";

const AppContent = () => {
  const [currentPage, setCurrentPage] = useState("home");
  const { user, logout, loading } = useAuth();

  // Show loading screen during initial auth check
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-indigo-600 mx-auto"></div>
          <p className="mt-4 text-lg text-gray-600 font-medium">Loading TrackSphere...</p>
        </div>
      </div>
    );
  }

  const renderPage = () => {
    switch (currentPage) {
      case "home":
        return <HomePage setCurrentPage={setCurrentPage} content={content} />;

      case "about":
        return <AboutPage content={content} />;

      case "assets":
        return (
          <ProtectedRoute onUnauthorized={() => setCurrentPage("login")}>
            <AssetsPage user={user} setCurrentPage={setCurrentPage} />
          </ProtectedRoute>
        );

      case "add-asset":
        return (
          <ProtectedRoute
            requireRole="admin"
            onUnauthorized={() => setCurrentPage("dashboard")}
          >
            <AddAssetPage user={user} setCurrentPage={setCurrentPage} />
          </ProtectedRoute>
        );

      case "dashboard":
        return (
          <ProtectedRoute onUnauthorized={() => setCurrentPage("login")}>
            <DashboardPage user={user} setCurrentPage={setCurrentPage} />
          </ProtectedRoute>
        );

      case "github":
        return <GitHubSearchPage />;

      case "login":
        return <LoginPage setCurrentPage={setCurrentPage} />;

      case "contact":
        return <ContactPage />;

      default:
        return <HomePage setCurrentPage={setCurrentPage} content={content} />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 font-sans">
      {/* Hide Header on Login page */}
      {currentPage !== "login" && (
        <Header
          currentPage={currentPage}
          setCurrentPage={setCurrentPage}
          user={user}
          logout={logout}
        />
      )}

      <main className="flex-grow">{renderPage()}</main>

      {/* Hide Footer on Login page */}
      {currentPage !== "login" && <Footer />}
    </div>
  );
};

const App = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;  