// src/contexts/AuthContext.js
import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import authService from "../services/authService";

const AuthContext = createContext(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  /**
   * Initialize auth state on mount
   */
  useEffect(() => {
    const initAuth = async () => {
      try {
        // Check if we have tokens
        if (!authService.isAuthenticated()) {
          setLoading(false);
          return;
        }

        // Try to get user from localStorage first (faster)
        const storedUser = authService.getStoredUser();
        if (storedUser) {
          setUser(storedUser);
        }

        // Then verify with backend
        const currentUser = await authService.getCurrentUser();
        setUser(currentUser);
      } catch (err) {
        console.error("Auth initialization failed:", err);
        // Clear invalid tokens
        authService.logout();
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initAuth();
  }, []);

  /**
   * Register a new user
   */
  const register = useCallback(async ({ name, email, password }) => {
    try {
      setError(null);
      setLoading(true);

      const { user } = await authService.register({ name, email, password });
      setUser(user);

      return { success: true, user };
    } catch (err) {
      const errorMessage = err?.response?.data?.message || err?.message || "Registration failed";
      setError(errorMessage);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Login user
   */
  const login = useCallback(async ({ email, password }) => {
    try {
      setError(null);
      setLoading(true);

      const { user } = await authService.login({ email, password });
      setUser(user);

      return { success: true, user };
    } catch (err) {
      const errorMessage = err?.response?.data?.message || err?.message || "Login failed";
      const errorCode = err?.response?.data?.error;

      setError(errorMessage);
      return {
        success: false,
        error: errorMessage,
        code: errorCode,
        attemptsRemaining: err?.response?.data?.attemptsRemaining,
      };
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Logout user
   */
  const logout = useCallback(async () => {
    try {
      setLoading(true);
      await authService.logout();
      setUser(null);
      setError(null);
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Update user profile
   */
  const updateUser = useCallback((updatedUser) => {
    setUser(updatedUser);
    authService.getStoredUser(); // Update localStorage
  }, []);

  /**
   * Change password
   */
  const changePassword = useCallback(async ({ currentPassword, newPassword }) => {
    try {
      setError(null);
      await authService.changePassword({ currentPassword, newPassword });
      return { success: true };
    } catch (err) {
      const errorMessage = err?.response?.data?.message || err?.message || "Password change failed";
      setError(errorMessage);
      return { success: false, error: errorMessage };
    }
  }, []);

  /**
   * Check if user has specific role
   */
  const hasRole = useCallback(
    (role) => {
      return user && user.role === role;
    },
    [user]
  );

  /**
   * Check if user is admin
   */
  const isAdmin = useCallback(() => {
    return hasRole("admin");
  }, [hasRole]);

  /**
   * Refresh user data
   */
  const refreshUser = useCallback(async () => {
    try {
      const currentUser = await authService.getCurrentUser();
      setUser(currentUser);
      return currentUser;
    } catch (err) {
      console.error("Failed to refresh user:", err);
      throw err;
    }
  }, []);

  const value = {
    user,
    loading,
    error,
    isAuthenticated: !!user,
    register,
    login,
    logout,
    updateUser,
    changePassword,
    hasRole,
    isAdmin,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};