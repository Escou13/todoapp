const passport = require('passport');
const JwtStrategy = require('passport-jwt').Strategy;
const ExtractJwt = require('passport-jwt').ExtractJwt;
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const { db } = require('./database');
const logger = require('./logger');

// Configuration de la stratégie JWT
const jwtOptions = {
    jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        ExtractJwt.fromBodyField('token'),
        ExtractJwt.fromUrlQueryParameter('token'),
        // Extraction depuis les cookies
        (req) => {
            let token = null;
            if (req && req.cookies) {
                token = req.cookies.accessToken;
            }
            return token;
        }
    ]),
    secretOrKey: process.env.JWT_SECRET,
    algorithms: ['HS256']
};

// Stratégie JWT pour l'authentification des API
passport.use('jwt', new JwtStrategy(jwtOptions, async (payload, done) => {
    try {
        // Vérifier si le token n'est pas expiré
        if (payload.exp && Date.now() >= payload.exp * 1000) {
            logger.security('Token JWT expiré', { userId: payload.sub });
            return done(null, false, { message: 'Token expiré' });
        }

        // Récupérer l'utilisateur depuis la base de données
        const result = await db.query(
            'SELECT id, email, first_name, last_name, avatar_url, is_verified, last_login FROM users WHERE id = $1',
            [payload.sub]
        );

        if (result.rows.length === 0) {
            logger.security('Utilisateur introuvable pour le token JWT', { userId: payload.sub });
            return done(null, false, { message: 'Utilisateur introuvable' });
        }

        const user = result.rows[0];

        // Vérifier si l'utilisateur est vérifié
        if (!user.is_verified) {
            logger.security('Utilisateur non vérifié tentant d\'accéder', { userId: user.id });
            return done(null, false, { message: 'Compte non vérifié' });
        }

        // Mettre à jour la dernière connexion
        await db.query(
            'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1',
            [user.id]
        );

        logger.auth('Authentification JWT réussie', { userId: user.id, email: user.email });
        return done(null, user);

    } catch (error) {
        logger.error('Erreur lors de l\'authentification JWT:', error);
        return done(error, false);
    }
}));

// Configuration Google OAuth2
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    passport.use('google', new GoogleStrategy({
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: '/api/auth/google/callback',
        scope: ['profile', 'email']
    }, async (accessToken, refreshToken, profile, done) => {
        try {
            logger.auth('Tentative d\'authentification Google', { 
                googleId: profile.id, 
                email: profile.emails[0].value 
            });

            // Vérifier si l'utilisateur existe déjà avec ce Google ID
            let result = await db.query(
                'SELECT * FROM users WHERE google_id = $1',
                [profile.id]
            );

            let user;

            if (result.rows.length > 0) {
                // Utilisateur existant avec Google ID
                user = result.rows[0];
                
                // Mettre à jour les informations si nécessaire
                await db.query(`
                    UPDATE users 
                    SET last_login = CURRENT_TIMESTAMP,
                        avatar_url = COALESCE($1, avatar_url),
                        first_name = COALESCE($2, first_name),
                        last_name = COALESCE($3, last_name)
                    WHERE id = $4
                `, [
                    profile.photos[0]?.value,
                    profile.name?.givenName,
                    profile.name?.familyName,
                    user.id
                ]);

                logger.auth('Connexion Google réussie (utilisateur existant)', { userId: user.id });

            } else {
                // Vérifier si un utilisateur existe avec le même email
                result = await db.query(
                    'SELECT * FROM users WHERE email = $1',
                    [profile.emails[0].value]
                );

                if (result.rows.length > 0) {
                    // Lier le compte Google à l'utilisateur existant
                    user = result.rows[0];
                    await db.query(
                        'UPDATE users SET google_id = $1, is_verified = TRUE, last_login = CURRENT_TIMESTAMP WHERE id = $2',
                        [profile.id, user.id]
                    );

                    logger.auth('Compte Google lié à un utilisateur existant', { userId: user.id });

                } else {
                    // Créer un nouveau utilisateur
                    const newUserResult = await db.query(`
                        INSERT INTO users (
                            email, first_name, last_name, google_id, 
                            avatar_url, is_verified, last_login
                        ) VALUES ($1, $2, $3, $4, $5, TRUE, CURRENT_TIMESTAMP)
                        RETURNING *
                    `, [
                        profile.emails[0].value,
                        profile.name?.givenName || '',
                        profile.name?.familyName || '',
                        profile.id,
                        profile.photos[0]?.value
                    ]);

                    user = newUserResult.rows[0];
                    
                    // Créer les catégories par défaut pour le nouvel utilisateur
                    await createDefaultCategories(user.id);

                    logger.auth('Nouvel utilisateur créé via Google', { userId: user.id });
                }
            }

            return done(null, user);

        } catch (error) {
            logger.error('Erreur lors de l\'authentification Google:', error);
            return done(error, null);
        }
    }));
} else {
    logger.warn('Configuration Google OAuth manquante - authentification Google désactivée');
}

// Sérialisation/désérialisation pour les sessions
passport.serializeUser((user, done) => {
    done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
    try {
        const result = await db.query(
            'SELECT id, email, first_name, last_name, avatar_url, is_verified FROM users WHERE id = $1',
            [id]
        );
        
        if (result.rows.length === 0) {
            return done(null, false);
        }
        
        done(null, result.rows[0]);
    } catch (error) {
        done(error, null);
    }
});

// Fonction pour créer les catégories par défaut
async function createDefaultCategories(userId) {
    const defaultCategories = [
        { name: 'urgent', icon: '🚨', color: '#ef4444' },
        { name: 'journalier', icon: '📅', color: '#3b82f6' },
        { name: 'projet', icon: '💼', color: '#8b5cf6' },
        { name: 'personnel', icon: '👤', color: '#10b981' },
        { name: 'travail', icon: '💻', color: '#f59e0b' },
        { name: 'sante', icon: '🏥', color: '#ec4899' },
        { name: 'loisir', icon: '🎮', color: '#06b6d4' }
    ];

    try {
        for (const category of defaultCategories) {
            await db.query(`
                INSERT INTO categories (user_id, name, icon, color, is_system)
                VALUES ($1, $2, $3, $4, FALSE)
                ON CONFLICT (user_id, name) DO NOTHING
            `, [userId, category.name, category.icon, category.color]);
        }
        
        logger.info('Catégories par défaut créées', { userId });
    } catch (error) {
        logger.error('Erreur lors de la création des catégories par défaut:', error);
        throw error;
    }
}

// Middleware d'authentification personnalisé
const authenticateJWT = (req, res, next) => {
    passport.authenticate('jwt', { session: false }, (err, user, info) => {
        if (err) {
            logger.error('Erreur d\'authentification JWT:', err);
            return res.status(500).json({ 
                error: 'Erreur interne du serveur',
                code: 'AUTH_ERROR'
            });
        }

        if (!user) {
            logger.security('Tentative d\'accès avec token invalide', { 
                ip: req.ip,
                userAgent: req.get('User-Agent'),
                info: info?.message 
            });
            
            return res.status(401).json({ 
                error: info?.message || 'Accès non autorisé',
                code: 'INVALID_TOKEN'
            });
        }

        req.user = user;
        next();
    })(req, res, next);
};

// Middleware d'authentification optionnelle
const optionalAuth = (req, res, next) => {
    passport.authenticate('jwt', { session: false }, (err, user) => {
        if (err) {
            logger.error('Erreur d\'authentification optionnelle:', err);
        }
        
        req.user = user || null;
        next();
    })(req, res, next);
};

// Configuration principale
function configurePassport() {
    logger.info('Configuration Passport initialisée');
    
    // Vérifier la configuration
    if (!process.env.JWT_SECRET) {
        logger.error('JWT_SECRET manquant dans les variables d\'environnement');
        throw new Error('JWT_SECRET requis');
    }
    
    if (process.env.JWT_SECRET.length < 32) {
        logger.warn('JWT_SECRET trop court, utilisez au moins 32 caractères');
    }
}

module.exports = {
    configurePassport,
    authenticateJWT,
    optionalAuth,
    createDefaultCategories
};