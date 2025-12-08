// backend/src/routes/auth.routes.js
import express from "express";
import jwt from "jsonwebtoken";
import { body, validationResult } from "express-validator";
import User from "../models/user.model.js";
import {
  authMiddleware,
  bruteForceProtection,
  recordFailedLogin,
  clearFailedAttempts,
  auditLog
} from "../middleware/auth.middleware.js";

const router = express.Router();

// ============================================================================
// VALIDATION RULES
// ============================================================================

const registerValidation = [
  body("email")
    .isEmail()
    .normalizeEmail()
    .withMessage("Invalid email address"),
  body("password")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters")
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
    .withMessage("Password must contain uppercase, lowercase, number, and special character"),
  body("name")
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Name must be between 2 and 100 characters")
    .matches(/^[a-zA-Z\s]+$/)
    .withMessage("Name can only contain letters and spaces"),
];

const loginValidation = [
  body("email")
    .isEmail()
    .normalizeEmail()
    .withMessage("Invalid email address"),
  body("password")
    .notEmpty()
    .withMessage("Password is required"),
];

const passwordChangeValidation = [
  body("currentPassword")
    .notEmpty()
    .withMessage("Current password is required"),
  body("newPassword")
    .isLength({ min: 8 })
    .withMessage("New password must be at least 8 characters")
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
    .withMessage("Password must contain uppercase, lowercase, number, and special character"),
];

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const generateAccessToken = (userId, role) => {
  return jwt.sign(
    { userId, role },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: process.env.JWT_ACCESS_EXPIRES || "15m" }
  );
};

const generateRefreshToken = (userId) => {
  return jwt.sign(
    { userId },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRES || "7d" }
  );
};

const sanitizeUser = (user) => ({
  id: user._id,
  email: user.email,
  name: user.name,
  role: user.role,
  createdAt: user.createdAt,
  lastLogin: user.lastLogin
});

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================

/**
 * @route   POST /api/auth/register
 * @desc    Register a new user
 * @access  Public
 */
router.post("/register", registerValidation, async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: "Validation failed",
        errors: errors.array()
      });
    }

    const { email, password, name } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        message: "User with this email already exists",
        error: "EMAIL_EXISTS"
      });
    }

    // Create new user (password will be hashed by pre-save hook)
    const user = new User({
      email,
      password,
      name,
      role: "user", // Default role
    });

    await user.save();

    // Generate tokens
    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = generateRefreshToken(user._id);

    // Save refresh token to user
    user.refreshToken = refreshToken;
    user.lastLogin = new Date();
    await user.save();

    console.log(`✅ New user registered: ${email}`);

    res.status(201).json({
      message: "Registration successful",
      accessToken,
      refreshToken,
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error(" Registration error:", error);
    res.status(500).json({
      message: "Registration failed",
      error: "SERVER_ERROR"
    });
  }
});

/**
 * @route   POST /api/auth/login
 * @desc    Login user
 * @access  Public
 */
router.post("/login", bruteForceProtection, loginValidation, async (req, res) => {
  try {
    // Validate input
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: "Validation failed",
        errors: errors.array()
      });
    }

    const { email, password } = req.body;

    // Find user and include password field
    const user = await User.findOne({ email }).select("+password");
    
    if (!user) {
      recordFailedLogin(email);
      return res.status(401).json({
        message: "Invalid email or password",
        error: "INVALID_CREDENTIALS"
      });
    }

    // Verify password
    const isPasswordValid = await user.comparePassword(password);
    
    if (!isPasswordValid) {
      const attempts = recordFailedLogin(email);
      
      return res.status(401).json({
        message: "Invalid email or password",
        error: "INVALID_CREDENTIALS",
        attemptsRemaining: Math.max(0, 5 - attempts.count)
      });
    }

    // Clear any failed login attempts
    clearFailedAttempts(email);

    // Generate new tokens
    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = generateRefreshToken(user._id);

    // Update user login info
    user.refreshToken = refreshToken;
    user.lastLogin = new Date();
    await user.save();

    console.log(` User logged in: ${email} from IP: ${req.ip}`);

    res.json({
      message: "Login successful",
      accessToken,
      refreshToken,
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error("❌ Login error:", error);
    res.status(500).json({
      message: "Login failed",
      error: "SERVER_ERROR"
    });
  }
});

/**
 * @route   POST /api/auth/refresh
 * @desc    Refresh access token using refresh token
 * @access  Public
 */
router.post("/refresh", async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(401).json({
        message: "Refresh token required",
        error: "NO_REFRESH_TOKEN"
      });
    }

    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

    // Find user and verify refresh token matches
    const user = await User.findById(decoded.userId).select("+refreshToken");
    
    if (!user || user.refreshToken !== refreshToken) {
      return res.status(403).json({
        message: "Invalid refresh token",
        error: "INVALID_REFRESH_TOKEN"
      });
    }

    // Generate new access token
    const newAccessToken = generateAccessToken(user._id, user.role);

    res.json({
      message: "Token refreshed",
      accessToken: newAccessToken
    });
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        message: "Refresh token expired. Please login again.",
        error: "REFRESH_TOKEN_EXPIRED"
      });
    }
    
    console.error(" Token refresh error:", error);
    res.status(403).json({
      message: "Invalid or expired refresh token",
      error: "INVALID_REFRESH_TOKEN"
    });
  }
});

/**
 * @route   POST /api/auth/logout
 * @desc    Logout user and invalidate refresh token
 * @access  Public
 */
router.post("/logout", async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      // Remove refresh token from database
      await User.updateOne(
        { refreshToken },
        { $unset: { refreshToken: 1 } }
      );
    }

    res.json({ message: "Logout successful" });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({
      message: "Logout failed",
      error: "SERVER_ERROR"
    });
  }
});

/**
 * @route   GET /api/auth/me
 * @desc    Get current user info
 * @access  Protected
 */
router.get("/me", authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-password -refreshToken");

    if (!user) {
      return res.status(404).json({
        message: "User not found",
        error: "USER_NOT_FOUND"
      });
    }

    res.json({ user: sanitizeUser(user) });
  } catch (error) {
    console.error("Get user error:", error);
    res.status(500).json({
      message: "Failed to fetch user",
      error: "SERVER_ERROR"
    });
  }
});

/**
 * @route   POST /api/auth/change-password
 * @desc    Change user password
 * @access  Protected
 */
router.post(
  "/change-password",
  authMiddleware,
  auditLog("PASSWORD_CHANGE"),
  passwordChangeValidation,
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          message: "Validation failed",
          errors: errors.array()
        });
      }

      const { currentPassword, newPassword } = req.body;

      // Fetch user with password
      const user = await User.findById(req.user.id).select("+password");
      
      if (!user) {
        return res.status(404).json({
          message: "User not found",
          error: "USER_NOT_FOUND"
        });
      }

      // Verify current password
      const isMatch = await user.comparePassword(currentPassword);
      
      if (!isMatch) {
        return res.status(400).json({
          message: "Current password is incorrect",
          error: "INVALID_PASSWORD"
        });
      }

      // Update password (will be hashed by pre-save hook)
      user.password = newPassword;
      await user.save();

      console.log(` Password changed for user: ${user.email}`);

      res.json({
        message: "Password changed successfully"
      });
    } catch (error) {
      console.error(" Password change error:", error);
      res.status(500).json({
        message: "Password change failed",
        error: "SERVER_ERROR"
      });
    }
  }
);

/**
 * @route   POST /api/auth/verify-token
 * @desc    Verify if a token is valid
 * @access  Public
 */
router.post("/verify-token", async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({
        message: "Token required",
        error: "NO_TOKEN"
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    
    res.json({
      valid: true,
      userId: decoded.userId,
      role: decoded.role
    });
  } catch (error) {
    res.json({
      valid: false,
      error: error.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN"
    });
  }
});

export default router;