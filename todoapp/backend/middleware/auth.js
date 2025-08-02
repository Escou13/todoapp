const jwt = require('jsonwebtoken');
const { db, cache } = require('../config/database');
const logger = require('../config/logger');

// Génération d'un token JWT
function generateAccessToken(userId, email) {
    const payload = {
        sub: userId,
        email: email,
        type: 'access',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + (15 * 60) // 15 minutes
    };
    
    return jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256' });
}

// Génération d'un refresh token
function generateRefreshToken(userId, email) {
    const payload = {
        sub: userId,
        email: email,
        type: 'refresh',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) // 7 jours
    };
    
    return jwt.sign(payload, process.env.JWT_REFRESH_SECRET, { algorithm: 'HS256' });
}

// Vérification d'un token JWT
function verifyToken(token, secret = process.env.JWT_SECRET) {
    try {
        return jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            throw { name: 'TokenExpiredError', message: 'Token expiré' };
        } else if (error.name === 'JsonWebTokenError') {
            throw { name: 'InvalidTokenError', message: 'Token invalide' };
        }
        throw error;
    }
}

// Middleware d'authentification principal
const authenticate = async (req, res, next) => {
    try {
        // Extraire le token depuis plusieurs sources possibles
        let token = null;
        
        // 1. Header Authorization: Bearer <token>
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.substring(7);
        }
        
        // 2. Cookie
        if (!token && req.cookies && req.cookies.accessToken) {
            token = req.cookies.accessToken;
        }
        
        // 3. Query parameter (moins sécurisé, pour des cas spécifiques)
        if (!token && req.query.token) {
            token = req.query.token;
        }
        
        if (!token) {
            logger.security('Tentative d\'accès sans token', {
                ip: req.ip,
                path: req.path,
                userAgent: req.get('User-Agent')
            });
            
            return res.status(401).json({
                error: 'Token d\'authentification requis',
                code: 'MISSING_TOKEN'
            });
        }
        
        // Vérifier si le token est en blacklist (cache Redis)
        const isBlacklisted = await cache.exists(`blacklist:${token}`);
        if (isBlacklisted) {
            logger.security('Tentative d\'utilisation d\'un token blacklisté', {
                ip: req.ip,
                token: token.substring(0, 20) + '...'
            });
            
            return res.status(401).json({
                error: 'Token révoqué',
                code: 'REVOKED_TOKEN'
            });
        }
        
        // Vérifier et décoder le token
        const decoded = verifyToken(token);
        
        if (decoded.type !== 'access') {
            return res.status(401).json({
                error: 'Type de token invalide',
                code: 'INVALID_TOKEN_TYPE'
            });
        }
        
        // Récupérer l'utilisateur depuis la base de données
        const result = await db.query(`
            SELECT id, email, first_name, last_name, avatar_url, is_verified, last_login
            FROM users 
            WHERE id = $1 AND is_verified = TRUE
        `, [decoded.sub]);
        
        if (result.rows.length === 0) {
            logger.security('Token valide mais utilisateur introuvable ou non vérifié', {
                userId: decoded.sub,
                ip: req.ip
            });
            
            return res.status(401).json({
                error: 'Utilisateur introuvable ou non vérifié',
                code: 'USER_NOT_FOUND'
            });
        }
        
        const user = result.rows[0];
        
        // Mettre à jour la dernière activité (en arrière-plan)
        setImmediate(async () => {
            try {
                await db.query(
                    'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1',
                    [user.id]
                );
            } catch (error) {
                logger.error('Erreur lors de la mise à jour de last_login:', error);
            }
        });
        
        // Ajouter l'utilisateur à la requête
        req.user = user;
        req.tokenPayload = decoded;
        
        logger.debug('Authentification réussie', {
            userId: user.id,
            email: user.email,
            path: req.path
        });
        
        next();
        
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            logger.security('Token expiré utilisé', {
                ip: req.ip,
                path: req.path
            });
            
            return res.status(401).json({
                error: 'Token expiré',
                code: 'TOKEN_EXPIRED'
            });
        }
        
        if (error.name === 'InvalidTokenError') {
            logger.security('Token invalide utilisé', {
                ip: req.ip,
                path: req.path,
                error: error.message
            });
            
            return res.status(401).json({
                error: 'Token invalide',
                code: 'INVALID_TOKEN'
            });
        }
        
        logger.error('Erreur lors de l\'authentification:', error);
        return res.status(500).json({
            error: 'Erreur interne du serveur',
            code: 'AUTH_ERROR'
        });
    }
};

// Middleware d'authentification optionnelle
const optionalAuth = async (req, res, next) => {
    try {
        let token = null;
        
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.substring(7);
        }
        
        if (!token && req.cookies && req.cookies.accessToken) {
            token = req.cookies.accessToken;
        }
        
        if (!token) {
            req.user = null;
            return next();
        }
        
        // Vérifier le token sans générer d'erreur si invalide
        try {
            const decoded = verifyToken(token);
            
            if (decoded.type === 'access') {
                const result = await db.query(`
                    SELECT id, email, first_name, last_name, avatar_url, is_verified
                    FROM users 
                    WHERE id = $1 AND is_verified = TRUE
                `, [decoded.sub]);
                
                if (result.rows.length > 0) {
                    req.user = result.rows[0];
                    req.tokenPayload = decoded;
                } else {
                    req.user = null;
                }
            } else {
                req.user = null;
            }
        } catch (tokenError) {
            req.user = null;
        }
        
        next();
        
    } catch (error) {
        logger.error('Erreur lors de l\'authentification optionnelle:', error);
        req.user = null;
        next();
    }
};

// Middleware de vérification des rôles (pour extension future)
const requireRole = (roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                error: 'Authentification requise',
                code: 'AUTH_REQUIRED'
            });
        }
        
        // Pour l'instant, tous les utilisateurs ont le même niveau d'accès
        // Cette fonction peut être étendue pour gérer des rôles
        next();
    };
};

// Fonction pour blacklister un token
const blacklistToken = async (token, expirationTime = 15 * 60) => {
    try {
        await cache.set(`blacklist:${token}`, true, expirationTime);
        logger.info('Token ajouté à la blacklist');
        return true;
    } catch (error) {
        logger.error('Erreur lors de l\'ajout du token à la blacklist:', error);
        return false;
    }
};

// Fonction pour créer et sauvegarder une session de refresh token
const createRefreshSession = async (userId, refreshToken, deviceInfo = {}, ipAddress = null) => {
    try {
        const hashedToken = require('crypto')
            .createHash('sha256')
            .update(refreshToken)
            .digest('hex');
        
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7); // 7 jours
        
        const session = await db.insertAndReturn('user_sessions', {
            user_id: userId,
            refresh_token_hash: hashedToken,
            device_info: JSON.stringify(deviceInfo),
            ip_address: ipAddress,
            expires_at: expiresAt
        });
        
        logger.info('Session de refresh token créée', {
            userId,
            sessionId: session.id
        });
        
        return session;
        
    } catch (error) {
        logger.error('Erreur lors de la création de la session refresh:', error);
        throw error;
    }
};

// Fonction pour valider un refresh token
const validateRefreshToken = async (refreshToken) => {
    try {
        // Vérifier le token JWT
        const decoded = verifyToken(refreshToken, process.env.JWT_REFRESH_SECRET);
        
        if (decoded.type !== 'refresh') {
            throw new Error('Type de token invalide');
        }
        
        // Vérifier si la session existe en base
        const hashedToken = require('crypto')
            .createHash('sha256')
            .update(refreshToken)
            .digest('hex');
        
        const result = await db.query(`
            SELECT s.*, u.email, u.is_verified
            FROM user_sessions s
            JOIN users u ON s.user_id = u.id
            WHERE s.refresh_token_hash = $1 
              AND s.expires_at > CURRENT_TIMESTAMP
              AND u.is_verified = TRUE
        `, [hashedToken]);
        
        if (result.rows.length === 0) {
            throw new Error('Session invalide ou expirée');
        }
        
        const session = result.rows[0];
        
        // Mettre à jour la dernière utilisation
        await db.query(
            'UPDATE user_sessions SET last_used = CURRENT_TIMESTAMP WHERE id = $1',
            [session.id]
        );
        
        return {
            userId: session.user_id,
            email: session.email,
            sessionId: session.id
        };
        
    } catch (error) {
        logger.security('Tentative d\'utilisation d\'un refresh token invalide', {
            error: error.message
        });
        throw error;
    }
};

// Fonction pour révoquer une session
const revokeSession = async (sessionId) => {
    try {
        await db.query('DELETE FROM user_sessions WHERE id = $1', [sessionId]);
        logger.info('Session révoquée', { sessionId });
        return true;
    } catch (error) {
        logger.error('Erreur lors de la révocation de session:', error);
        return false;
    }
};

// Fonction pour révoquer toutes les sessions d'un utilisateur
const revokeAllUserSessions = async (userId) => {
    try {
        const result = await db.query(
            'DELETE FROM user_sessions WHERE user_id = $1',
            [userId]
        );
        
        logger.info('Toutes les sessions utilisateur révoquées', {
            userId,
            count: result.rowCount
        });
        
        return result.rowCount;
    } catch (error) {
        logger.error('Erreur lors de la révocation des sessions utilisateur:', error);
        return 0;
    }
};

module.exports = {
    authenticate,
    optionalAuth,
    requireRole,
    generateAccessToken,
    generateRefreshToken,
    verifyToken,
    blacklistToken,
    createRefreshSession,
    validateRefreshToken,
    revokeSession,
    revokeAllUserSessions
};