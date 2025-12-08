// backend/src/middleware/auth.middleware.js
import jwt from "jsonwebtoken";
import User from "../models/user.model.js";

// In-memory store for tracking failed login attempts
// In production, use Redis for distributed systems
const loginAttempts = new Map();
const LOCK_DURATION = 15 * 60 * 1000; // 15 minutes
const MAX_ATTEMPTS = 5;

/**
 * Clean up old login attempt records (run periodically)
 */
const cleanupLoginAttempts = () => {
  const now = Date.now();
  for (const [key, data] of loginAttempts.entries()) {
    if (data.lockedUntil && data.lockedUntil < now) {
      loginAttempts.delete(key);
    }
  }
};

// Run cleanup every 5 minutes
setInterval(cleanupLoginAttempts, 5 * 60 * 1000);

/**
 * Check if account is locked due to too many failed attempts
 */
export const checkAccountLock = (identifier) => {
  const attempts = loginAttempts.get(identifier);
  
  if (!attempts) return { locked: false };
  
  const now = Date.now();
  
  if (attempts.lockedUntil && attempts.lockedUntil > now) {
    const remainingTime = Math.ceil((attempts.lockedUntil - now) / 1000 / 60);
    return {
      locked: true,
      remainingMinutes: remainingTime,
      attempts: attempts.count
    };
  }
  
  // Lock has expired, reset
  if (attempts.lockedUntil && attempts.lockedUntil <= now) {
    loginAttempts.delete(identifier);
    return { locked: false };
  }
  
  return { locked: false, attempts: attempts.count };
};

/**
 * Record failed login attempt
 */
export const recordFailedLogin = (identifier) => {
  const attempts = loginAttempts.get(identifier) || { count: 0, lockedUntil: null };
  attempts.count += 1;
  attempts.lastAttempt = Date.now();
  
  if (attempts.count >= MAX_ATTEMPTS) {
    attempts.lockedUntil = Date.now() + LOCK_DURATION;
    console.warn(`⚠️ Account locked: ${identifier} (${attempts.count} failed attempts)`);
  }
  
  loginAttempts.set(identifier, attempts);
  
  return attempts;
};

/**
 * Clear failed login attempts (after successful login)
 */
export const clearFailedAttempts = (identifier) => {
  loginAttempts.delete(identifier);
};

/**
 * Brute force prevention middleware
 * Use before login routes
 */
export const bruteForceProtection = (req, res, next) => {
  const identifier = req.body.email || req.ip;
  const lockStatus = checkAccountLock(identifier);
  
  if (lockStatus.locked) {
    return res.status(429).json({
      message: `Too many failed login attempts. Account locked for ${lockStatus.remainingMinutes} minutes.`,
      lockedUntil: lockStatus.remainingMinutes,
      error: "ACCOUNT_LOCKED"
    });
  }
  
  next();
};

/**
 * Verify JWT Access Token
 */
export const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ 
        message: "No token provided",
        error: "NO_TOKEN" 
      });
    }

    const token = authHeader.split(" ")[1];

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);

    // Optional: Check if user still exists and is active
    const user = await User.findById(decoded.userId).select("-password -refreshToken");
    
    if (!user) {
      return res.status(401).json({ 
        message: "User not found",
        error: "USER_NOT_FOUND" 
      });
    }

    // Attach user info to request
    req.user = {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
      name: user.name
    };

    // Security logging
    req.userAudit = {
      userId: user._id,
      email: user.email,
      ip: req.ip,
      userAgent: req.get("user-agent"),
      timestamp: new Date()
    };

    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ 
        message: "Token expired",
        error: "TOKEN_EXPIRED",
        expiredAt: error.expiredAt 
      });
    }
    
    if (error.name === "JsonWebTokenError") {
      return res.status(403).json({ 
        message: "Invalid token",
        error: "INVALID_TOKEN" 
      });
    }
    
    console.error("Auth middleware error:", error);
    return res.status(403).json({ 
      message: "Authentication failed",
      error: "AUTH_FAILED" 
    });
  }
};

/**
 * Role-Based Access Control (RBAC)
 * @param {...string} allowedRoles - Roles that can access this route
 */
export const roleMiddleware = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        message: "Authentication required",
        error: "NOT_AUTHENTICATED" 
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      console.warn(`⚠️ Access denied: ${req.user.email} (${req.user.role}) tried to access ${req.originalUrl}`);
      
      return res.status(403).json({
        message: "Access denied. Insufficient permissions.",
        error: "INSUFFICIENT_PERMISSIONS",
        required: allowedRoles,
        current: req.user.role
      });
    }

    next();
  };
};

/**
 * Optional Authentication
 * Routes that work with or without authentication
 */
export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];

    try {
      const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
      const user = await User.findById(decoded.userId).select("-password -refreshToken");
      
      if (user) {
        req.user = {
          id: user._id.toString(),
          email: user.email,
          role: user.role,
          name: user.name
        };
      }
    } catch (error) {
      // Invalid token, but we don't block the request
      req.user = null;
    }
  }

  next();
};

/**
 * Ownership verification helper
 * Checks if the user owns a resource or is an admin
 */
export const verifyOwnership = (resourceUserId, req) => {
  const isOwner = resourceUserId.toString() === req.user.id;
  const isAdmin = req.user.role === "admin";
  return isOwner || isAdmin;
};

/**
 * Security headers middleware
 */
export const securityHeaders = (req, res, next) => {
  // Prevent clickjacking
  res.setHeader("X-Frame-Options", "DENY");
  
  // Prevent MIME type sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");
  
  // Enable XSS protection
  res.setHeader("X-XSS-Protection", "1; mode=block");
  
  // Referrer policy
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  
  next();
};

/**
 * Audit logging middleware
 * Logs important actions for security monitoring
 */
export const auditLog = (action) => {
  return (req, res, next) => {
    const originalJson = res.json;
    
    res.json = function(data) {
      // Log successful actions
      if (res.statusCode >= 200 && res.statusCode < 300) {
        console.log(`📝 AUDIT: ${action} | User: ${req.user?.email || 'anonymous'} | IP: ${req.ip} | Time: ${new Date().toISOString()}`);
      }
      
      originalJson.call(this, data);
    };
    
    next();
  };
};

export default {
  authMiddleware,
  roleMiddleware,
  optionalAuth,
  bruteForceProtection,
  checkAccountLock,
  recordFailedLogin,
  clearFailedAttempts,
  verifyOwnership,
  securityHeaders,
  auditLog
};