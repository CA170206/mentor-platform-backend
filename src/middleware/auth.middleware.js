
import jwt from "jsonwebtoken";

export const protect = (req, res, next) => {
    try {
        const token = req.cookies?.mentor_token;

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authentication required. Please login.",
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        if (decoded.purpose && decoded.purpose !== "auth") {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired authentication token.",
            });
        }

        req.user = {
            userId: decoded.userId,
            role: decoded.role,
        };

        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired authentication token.",
        });
    }
};

// Restrict access by role
export const authorize = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access this resource.",
            });
        }

        next();
    };
};
