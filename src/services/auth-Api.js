// Adjust field names here if your backend returns something different.
// I'm assuming:
// - POST /auth/login  -> { message, accessToken, refreshToken?, user }
// - POST /auth/register -> { message, user } (or similar)
// - GET /auth/me -> { user }


// src/services/authService.js
import backend from "./backend";

/**
 * Token Management Service
 */
class TokenManager {
  static ACCESS_TOKEN_KEY = "accessToken";
  static REFRESH_TOKEN_KEY = "refreshToken";
  static USER_KEY = "user";

  static setTokens(accessToken, refreshToken) {
    if (accessToken) {
      localStorage.setItem(this.ACCESS_TOKEN_KEY, accessToken);
    }
    if (refreshToken) {
      localStorage.setItem(this.REFRESH_TOKEN_KEY, refreshToken);
    }
  }

  static getAccessToken() {
    return localStorage.getItem(this.ACCESS_TOKEN_KEY);
  }

  static getRefreshToken() {
    return localStorage.getItem(this.REFRESH_TOKEN_KEY);
  }

  static clearTokens() {
    localStorage.removeItem(this.ACCESS_TOKEN_KEY);
    localStorage.removeItem(this.REFRESH_TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
  }

  static setUser(user) {
    localStorage.setItem(this.USER_KEY, JSON.stringify(user));
  }

  static getUser() {
    const userStr = localStorage.getItem(this.USER_KEY);
    return userStr ? JSON.parse(userStr) : null;
  }

  static isAuthenticated() {
    return !!this.getAccessToken();
  }
}

/**
 * Authentication Service
 */
class AuthService {
  constructor() {
    this.setupInterceptors();
    this.refreshPromise = null; // Prevent multiple simultaneous refresh requests
  }

  /**
   * Setup axios interceptors for automatic token refresh
   */
  setupInterceptors() {
    // Request interceptor - attach token to every request
    backend.interceptors.request.use(
      (config) => {
        const token = TokenManager.getAccessToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // Response interceptor - handle token expiration
    backend.interceptors.response.use(
      (response) => response,
      async (error) => {
        const originalRequest = error.config;

        // If error is 401 and we haven't tried to refresh yet
        if (
          error.response?.status === 401 &&
          error.response?.data?.error === "TOKEN_EXPIRED" &&
          !originalRequest._retry
        ) {
          originalRequest._retry = true;

          try {
            // Refresh the token
            const newAccessToken = await this.refreshAccessToken();

            // Update the failed request with new token
            originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;

            // Retry the original request
            return backend(originalRequest);
          } catch (refreshError) {
            // Refresh failed - logout user
            this.logout();
            window.location.href = "/login";
            return Promise.reject(refreshError);
          }
        }

        return Promise.reject(error);
      }
    );
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshAccessToken() {
    // Prevent multiple simultaneous refresh requests
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        const refreshToken = TokenManager.getRefreshToken();

        if (!refreshToken) {
          throw new Error("No refresh token available");
        }

        const response = await backend.post("/auth/refresh", { refreshToken });
        const { accessToken } = response.data;

        TokenManager.setTokens(accessToken, null);

        return accessToken;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  /**
   * Register a new user
   */
  async register({ name, email, password }) {
    const response = await backend.post("/auth/register", {
      name,
      email,
      password,
    });

    const { accessToken, refreshToken, user } = response.data;

    TokenManager.setTokens(accessToken, refreshToken);
    TokenManager.setUser(user);

    return { user, accessToken };
  }

  /**
   * Login user
   */
  async login({ email, password }) {
    const response = await backend.post("/auth/login", {
      email,
      password,
    });

    const { accessToken, refreshToken, user } = response.data;

    TokenManager.setTokens(accessToken, refreshToken);
    TokenManager.setUser(user);

    return { user, accessToken };
  }

  /**
   * Logout user
   */
  async logout() {
    try {
      const refreshToken = TokenManager.getRefreshToken();

      if (refreshToken) {
        await backend.post("/auth/logout", { refreshToken });
      }
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      TokenManager.clearTokens();
    }
  }

  /**
   * Get current user from backend
   */
  async getCurrentUser() {
    try {
      const response = await backend.get("/auth/me");
      const user = response.data.user;

      TokenManager.setUser(user);

      return user;
    } catch (error) {
      TokenManager.clearTokens();
      throw error;
    }
  }

  /**
   * Change password
   */
  async changePassword({ currentPassword, newPassword }) {
    const response = await backend.post("/auth/change-password", {
      currentPassword,
      newPassword,
    });

    return response.data;
  }

  /**
   * Verify if token is valid
   */
  async verifyToken(token) {
    try {
      const response = await backend.post("/auth/verify-token", { token });
      return response.data.valid;
    } catch (error) {
      return false;
    }
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated() {
    return TokenManager.isAuthenticated();
  }

  /**
   * Get stored user
   */
  getStoredUser() {
    return TokenManager.getUser();
  }

  /**
   * Check if user has specific role
   */
  hasRole(role) {
    const user = TokenManager.getUser();
    return user && user.role === role;
  }

  /**
   * Check if user is admin
   */
  isAdmin() {
    return this.hasRole("admin");
  }
}

// Create and export singleton instance
const authService = new AuthService();
export default authService;

// Also export TokenManager for direct access if needed
export { TokenManager };
