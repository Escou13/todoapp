const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const passport = require('passport');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

const { db, cache } = require('../config/database');
const logger = require('../config/logger');
const authMiddleware = require('../middleware/auth');
const { createDefaultCategories } = require('../config/passport');

const router = express.Router();

// Rate limiting spécifique pour les routes d'authentification
const strictAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 3, // 3 tentatives par IP
    message: {
        error: 'Trop de tentatives de connexion, veuillez réessayer dans 15 minutes',
        retryAfter: 900
    },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 heure
    max: 3, // 3 inscriptions par IP par heure
    message: {
        error: 'Trop d\'inscriptions, veuillez réessayer dans 1 heure',
        retryAfter: 3600
    }
});

// Validation des entrées
const registerValidation = [
    body('email')
        .isEmail()
        .normalizeEmail()
        .withMessage('Email invalide'),
    body('password')
        .isLength({ min: 8 })
        .withMessage('Le mot de passe doit contenir au moins 8 caractères')
        .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
        .withMessage('Le mot de passe doit contenir au moins une minuscule, une majuscule, un chiffre et un caractère spécial'),
    body('firstName')
        .trim()
        .isLength({ min: 1, max: 100 })
        .withMessage('Le prénom est requis (max 100 caractères)'),
    body('lastName')
        .trim()
        .isLength({ min: 1, max: 100 })
        .withMessage('Le nom est requis (max 100 caractères)')
];

const loginValidation = [
    body('email')
        .isEmail()
        .normalizeEmail()
        .withMessage('Email invalide'),
    body('password')
        .notEmpty()
        .withMessage('Mot de passe requis')
];

// Fonction pour logger les tentatives de connexion
async function logLoginAttempt(ip, email, success, userAgent) {
    try {
        await db.query(`
            INSERT INTO login_attempts (ip_address, email, success, user_agent)
            VALUES ($1, $2, $3, $4)
        `, [ip, email, success, userAgent]);
    } catch (error) {
        logger.error('Erreur lors de l\'enregistrement de la tentative de connexion:', error);
    }
}

// Route d'inscription
router.post('/register', registerLimiter, registerValidation, async (req, res) => {
    try {
        // Vérifier les erreurs de validation
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            logger.security('Tentative d\'inscription avec données invalides', {
                ip: req.ip,
                errors: errors.array()
            });
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const { email, password, firstName, lastName } = req.body;

        // Vérifier si l'utilisateur existe déjà
        const existingUser = await db.query(
            'SELECT id FROM users WHERE email = $1',
            [email]
        );

        if (existingUser.rows.length > 0) {
            logger.security('Tentative d\'inscription avec email existant', {
                ip: req.ip,
                email
            });
            return res.status(409).json({
                error: 'Un compte existe déjà avec cet email'
            });
        }

        // Hacher le mot de passe
        const saltRounds = 12;
        const passwordHash = await bcrypt.hash(password, saltRounds);

        // Générer un token de vérification
        const verificationToken = crypto.randomBytes(32).toString('hex');

        // Créer l'utilisateur
        const newUser = await db.insertAndReturn('users', {
            email,
            password_hash: passwordHash,
            first_name: firstName,
            last_name: lastName,
            verification_token: verificationToken,
            is_verified: false // En production, envoyer un email de vérification
        });

        // Créer les catégories par défaut
        await createDefaultCategories(newUser.id);

        logger.auth('Nouvel utilisateur inscrit', {
            userId: newUser.id,
            email: newUser.email,
            ip: req.ip
        });

        // En production, envoyer un email de vérification ici
        // Pour le développement, on vérifie automatiquement
        if (process.env.NODE_ENV === 'development') {
            await db.query(
                'UPDATE users SET is_verified = TRUE, verification_token = NULL WHERE id = $1',
                [newUser.id]
            );
        }

        res.status(201).json({
            message: 'Compte créé avec succès',
            user: {
                id: newUser.id,
                email: newUser.email,
                firstName: newUser.first_name,
                lastName: newUser.last_name,
                isVerified: process.env.NODE_ENV === 'development'
            }
        });

    } catch (error) {
        logger.error('Erreur lors de l\'inscription:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Route de connexion
router.post('/login', strictAuthLimiter, loginValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            await logLoginAttempt(req.ip, req.body.email, false, req.get('User-Agent'));
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const { email, password } = req.body;

        // Récupérer l'utilisateur
        const result = await db.query(
            'SELECT id, email, password_hash, first_name, last_name, avatar_url, is_verified FROM users WHERE email = $1',
            [email]
        );

        if (result.rows.length === 0) {
            await logLoginAttempt(req.ip, email, false, req.get('User-Agent'));
            logger.security('Tentative de connexion avec email inexistant', {
                ip: req.ip,
                email
            });
            return res.status(401).json({
                error: 'Email ou mot de passe incorrect'
            });
        }

        const user = result.rows[0];

        // Vérifier si le compte est vérifié
        if (!user.is_verified) {
            await logLoginAttempt(req.ip, email, false, req.get('User-Agent'));
            return res.status(401).json({
                error: 'Compte non vérifié, veuillez vérifier votre email'
            });
        }

        // Vérifier le mot de passe
        const passwordValid = await bcrypt.compare(password, user.password_hash);
        if (!passwordValid) {
            await logLoginAttempt(req.ip, email, false, req.get('User-Agent'));
            logger.security('Tentative de connexion avec mot de passe incorrect', {
                ip: req.ip,
                email,
                userId: user.id
            });
            return res.status(401).json({
                error: 'Email ou mot de passe incorrect'
            });
        }

        // Générer les tokens
        const accessToken = authMiddleware.generateAccessToken(user.id, user.email);
        const refreshToken = authMiddleware.generateRefreshToken(user.id, user.email);

        // Créer la session de refresh token
        const deviceInfo = {
            userAgent: req.get('User-Agent'),
            platform: req.get('sec-ch-ua-platform') || 'unknown'
        };

        await authMiddleware.createRefreshSession(
            user.id,
            refreshToken,
            deviceInfo,
            req.ip
        );

        // Logger la connexion réussie
        await logLoginAttempt(req.ip, email, true, req.get('User-Agent'));
        logger.auth('Connexion réussie', {
            userId: user.id,
            email: user.email,
            ip: req.ip
        });

        // Configurer les cookies sécurisés
        const cookieOptions = {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax',
            domain: process.env.COOKIE_DOMAIN
        };

        res.cookie('accessToken', accessToken, {
            ...cookieOptions,
            maxAge: 15 * 60 * 1000 // 15 minutes
        });

        res.cookie('refreshToken', refreshToken, {
            ...cookieOptions,
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 jours
        });

        res.json({
            message: 'Connexion réussie',
            user: {
                id: user.id,
                email: user.email,
                firstName: user.first_name,
                lastName: user.last_name,
                avatarUrl: user.avatar_url
            },
            tokens: {
                accessToken,
                refreshToken
            }
        });

    } catch (error) {
        logger.error('Erreur lors de la connexion:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Route pour rafraîchir le token
router.post('/refresh', async (req, res) => {
    try {
        let refreshToken = req.body.refreshToken || req.cookies.refreshToken;

        if (!refreshToken) {
            return res.status(401).json({
                error: 'Refresh token requis'
            });
        }

        // Valider le refresh token
        const sessionData = await authMiddleware.validateRefreshToken(refreshToken);

        // Générer un nouveau access token
        const newAccessToken = authMiddleware.generateAccessToken(
            sessionData.userId,
            sessionData.email
        );

        logger.auth('Token rafraîchi', {
            userId: sessionData.userId,
            sessionId: sessionData.sessionId
        });

        // Mettre à jour le cookie
        const cookieOptions = {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax',
            domain: process.env.COOKIE_DOMAIN,
            maxAge: 15 * 60 * 1000 // 15 minutes
        };

        res.cookie('accessToken', newAccessToken, cookieOptions);

        res.json({
            message: 'Token rafraîchi',
            accessToken: newAccessToken
        });

    } catch (error) {
        logger.security('Échec du rafraîchissement de token', {
            ip: req.ip,
            error: error.message
        });

        // Nettoyer les cookies en cas d'erreur
        res.clearCookie('accessToken');
        res.clearCookie('refreshToken');

        res.status(401).json({
            error: 'Refresh token invalide ou expiré'
        });
    }
});

// Route de déconnexion
router.post('/logout', authMiddleware.authenticate, async (req, res) => {
    try {
        const refreshToken = req.body.refreshToken || req.cookies.refreshToken;
        const accessToken = req.headers.authorization?.substring(7) || req.cookies.accessToken;

        // Blacklister l'access token
        if (accessToken) {
            await authMiddleware.blacklistToken(accessToken);
        }

        // Révoquer la session de refresh token
        if (refreshToken) {
            try {
                const sessionData = await authMiddleware.validateRefreshToken(refreshToken);
                await authMiddleware.revokeSession(sessionData.sessionId);
            } catch (error) {
                // Ignorer les erreurs de validation du refresh token lors de la déconnexion
            }
        }

        // Nettoyer les cookies
        res.clearCookie('accessToken');
        res.clearCookie('refreshToken');

        logger.auth('Déconnexion réussie', {
            userId: req.user.id,
            ip: req.ip
        });

        res.json({
            message: 'Déconnexion réussie'
        });

    } catch (error) {
        logger.error('Erreur lors de la déconnexion:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Route pour déconnecter toutes les sessions
router.post('/logout-all', authMiddleware.authenticate, async (req, res) => {
    try {
        const count = await authMiddleware.revokeAllUserSessions(req.user.id);

        // Nettoyer les cookies
        res.clearCookie('accessToken');
        res.clearCookie('refreshToken');

        logger.auth('Déconnexion de toutes les sessions', {
            userId: req.user.id,
            sessionCount: count,
            ip: req.ip
        });

        res.json({
            message: `Déconnecté de ${count} session(s)`
        });

    } catch (error) {
        logger.error('Erreur lors de la déconnexion globale:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Route Google OAuth - Initiation
router.get('/google', passport.authenticate('google', {
    scope: ['profile', 'email']
}));

// Route Google OAuth - Callback
router.get('/google/callback', 
    passport.authenticate('google', { failureRedirect: '/login?error=google_auth_failed' }),
    async (req, res) => {
        try {
            const user = req.user;

            // Générer les tokens
            const accessToken = authMiddleware.generateAccessToken(user.id, user.email);
            const refreshToken = authMiddleware.generateRefreshToken(user.id, user.email);

            // Créer la session de refresh token
            const deviceInfo = {
                userAgent: req.get('User-Agent'),
                platform: 'Google OAuth',
                method: 'google'
            };

            await authMiddleware.createRefreshSession(
                user.id,
                refreshToken,
                deviceInfo,
                req.ip
            );

            logger.auth('Connexion Google réussie', {
                userId: user.id,
                email: user.email,
                ip: req.ip
            });

            // Configurer les cookies
            const cookieOptions = {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax',
                domain: process.env.COOKIE_DOMAIN
            };

            res.cookie('accessToken', accessToken, {
                ...cookieOptions,
                maxAge: 15 * 60 * 1000
            });

            res.cookie('refreshToken', refreshToken, {
                ...cookieOptions,
                maxAge: 7 * 24 * 60 * 60 * 1000
            });

            // Rediriger vers l'application
            res.redirect(`${process.env.FRONTEND_URL}?auth=success`);

        } catch (error) {
            logger.error('Erreur lors du callback Google:', error);
            res.redirect(`${process.env.FRONTEND_URL}/login?error=google_callback_error`);
        }
    }
);

// Route pour vérifier le statut d'authentification
router.get('/me', authMiddleware.authenticate, (req, res) => {
    res.json({
        user: {
            id: req.user.id,
            email: req.user.email,
            firstName: req.user.first_name,
            lastName: req.user.last_name,
            avatarUrl: req.user.avatar_url,
            lastLogin: req.user.last_login
        }
    });
});

// Route pour lister les sessions actives
router.get('/sessions', authMiddleware.authenticate, async (req, res) => {
    try {
        const result = await db.query(`
            SELECT id, device_info, ip_address, created_at, last_used
            FROM user_sessions
            WHERE user_id = $1 AND expires_at > CURRENT_TIMESTAMP
            ORDER BY last_used DESC
        `, [req.user.id]);

        const sessions = result.rows.map(session => ({
            id: session.id,
            deviceInfo: JSON.parse(session.device_info || '{}'),
            ipAddress: session.ip_address,
            createdAt: session.created_at,
            lastUsed: session.last_used,
            isCurrent: false // TODO: identifier la session courante
        }));

        res.json({ sessions });

    } catch (error) {
        logger.error('Erreur lors de la récupération des sessions:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Route pour révoquer une session spécifique
router.delete('/sessions/:sessionId', authMiddleware.authenticate, async (req, res) => {
    try {
        const { sessionId } = req.params;

        // Vérifier que la session appartient à l'utilisateur
        const result = await db.query(
            'SELECT id FROM user_sessions WHERE id = $1 AND user_id = $2',
            [sessionId, req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Session non trouvée'
            });
        }

        await authMiddleware.revokeSession(sessionId);

        logger.auth('Session révoquée', {
            userId: req.user.id,
            sessionId,
            ip: req.ip
        });

        res.json({
            message: 'Session révoquée'
        });

    } catch (error) {
        logger.error('Erreur lors de la révocation de session:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

module.exports = router;