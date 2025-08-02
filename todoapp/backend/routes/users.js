const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const { db, cache } = require('../config/database');
const logger = require('../config/logger');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

// Validation du profil utilisateur
const profileValidation = [
    body('firstName')
        .optional()
        .trim()
        .isLength({ min: 1, max: 100 })
        .withMessage('Prénom invalide (1-100 caractères)'),
    body('lastName')
        .optional()
        .trim()
        .isLength({ min: 1, max: 100 })
        .withMessage('Nom invalide (1-100 caractères)'),
    body('email')
        .optional()
        .isEmail()
        .normalizeEmail()
        .withMessage('Email invalide')
];

const passwordValidation = [
    body('currentPassword')
        .notEmpty()
        .withMessage('Mot de passe actuel requis'),
    body('newPassword')
        .isLength({ min: 8 })
        .withMessage('Le nouveau mot de passe doit contenir au moins 8 caractères')
        .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
        .withMessage('Le nouveau mot de passe doit contenir au moins une minuscule, une majuscule, un chiffre et un caractère spécial')
];

// Récupérer le profil de l'utilisateur connecté
router.get('/profile', async (req, res) => {
    try {
        const userId = req.user.id;

        const result = await db.query(`
            SELECT 
                id, email, first_name, last_name, avatar_url, 
                is_verified, last_login, created_at,
                (SELECT COUNT(*) FROM tasks WHERE user_id = $1) as total_tasks,
                (SELECT COUNT(*) FROM tasks WHERE user_id = $1 AND is_completed = TRUE) as completed_tasks
            FROM users 
            WHERE id = $1
        `, [userId]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Utilisateur non trouvé'
            });
        }

        const user = result.rows[0];

        // Récupérer les statistiques d'activité récente
        const activityStats = await db.query(`
            SELECT 
                COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END) as tasks_created_week,
                COUNT(CASE WHEN completed_at >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END) as tasks_completed_week,
                COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '30 days' THEN 1 END) as tasks_created_month
            FROM tasks
            WHERE user_id = $1
        `, [userId]);

        const activity = activityStats.rows[0];

        logger.api('Profil utilisateur récupéré', { userId });

        res.json({
            user: {
                id: user.id,
                email: user.email,
                firstName: user.first_name,
                lastName: user.last_name,
                avatarUrl: user.avatar_url,
                isVerified: user.is_verified,
                lastLogin: user.last_login,
                createdAt: user.created_at,
                stats: {
                    totalTasks: parseInt(user.total_tasks),
                    completedTasks: parseInt(user.completed_tasks),
                    tasksCreatedThisWeek: parseInt(activity.tasks_created_week),
                    tasksCompletedThisWeek: parseInt(activity.tasks_completed_week),
                    tasksCreatedThisMonth: parseInt(activity.tasks_created_month)
                }
            }
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération du profil:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Mettre à jour le profil utilisateur
router.put('/profile', profileValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const userId = req.user.id;
        const { firstName, lastName, email } = req.body;

        // Préparer les mises à jour
        const updates = {};
        if (firstName !== undefined) updates.first_name = firstName;
        if (lastName !== undefined) updates.last_name = lastName;
        if (email !== undefined) updates.email = email;

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                error: 'Aucune donnée à mettre à jour'
            });
        }

        // Vérifier l'unicité de l'email si modifié
        if (email) {
            const emailCheck = await db.query(
                'SELECT id FROM users WHERE email = $1 AND id != $2',
                [email, userId]
            );

            if (emailCheck.rows.length > 0) {
                return res.status(409).json({
                    error: 'Cet email est déjà utilisé'
                });
            }

            // Si l'email change, marquer comme non vérifié (en production)
            if (process.env.NODE_ENV === 'production') {
                updates.is_verified = false;
                // TODO: Envoyer un email de vérification
            }
        }

        // Effectuer la mise à jour
        const updatedUser = await db.updateAndReturn('users', updates, { id: userId });

        logger.api('Profil utilisateur mis à jour', {
            userId,
            updates: Object.keys(updates)
        });

        res.json({
            message: 'Profil mis à jour avec succès',
            user: {
                id: updatedUser.id,
                email: updatedUser.email,
                firstName: updatedUser.first_name,
                lastName: updatedUser.last_name,
                avatarUrl: updatedUser.avatar_url,
                isVerified: updatedUser.is_verified
            }
        });

    } catch (error) {
        logger.error('Erreur lors de la mise à jour du profil:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Changer le mot de passe
router.put('/password', passwordValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const userId = req.user.id;
        const { currentPassword, newPassword } = req.body;

        // Récupérer le mot de passe actuel
        const result = await db.query(
            'SELECT password_hash FROM users WHERE id = $1',
            [userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Utilisateur non trouvé'
            });
        }

        const user = result.rows[0];

        // Vérifier si l'utilisateur a un mot de passe (pas OAuth)
        if (!user.password_hash) {
            return res.status(400).json({
                error: 'Impossible de changer le mot de passe pour un compte OAuth'
            });
        }

        // Vérifier le mot de passe actuel
        const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password_hash);
        if (!isCurrentPasswordValid) {
            logger.security('Tentative de changement de mot de passe avec mot de passe incorrect', {
                userId,
                ip: req.ip
            });
            
            return res.status(401).json({
                error: 'Mot de passe actuel incorrect'
            });
        }

        // Vérifier que le nouveau mot de passe est différent
        const isSamePassword = await bcrypt.compare(newPassword, user.password_hash);
        if (isSamePassword) {
            return res.status(400).json({
                error: 'Le nouveau mot de passe doit être différent de l\'actuel'
            });
        }

        // Hacher le nouveau mot de passe
        const saltRounds = 12;
        const newPasswordHash = await bcrypt.hash(newPassword, saltRounds);

        // Mettre à jour le mot de passe
        await db.query(
            'UPDATE users SET password_hash = $1 WHERE id = $2',
            [newPasswordHash, userId]
        );

        // Révoquer toutes les sessions sauf la courante
        await authMiddleware.revokeAllUserSessions(userId);

        logger.security('Mot de passe changé avec succès', {
            userId,
            ip: req.ip
        });

        res.json({
            message: 'Mot de passe changé avec succès. Toutes les autres sessions ont été révoquées.'
        });

    } catch (error) {
        logger.error('Erreur lors du changement de mot de passe:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Supprimer le compte utilisateur
router.delete('/account', async (req, res) => {
    try {
        const { password, confirmation } = req.body;
        const userId = req.user.id;

        if (confirmation !== 'DELETE_MY_ACCOUNT') {
            return res.status(400).json({
                error: 'Confirmation de suppression requise'
            });
        }

        // Récupérer l'utilisateur
        const result = await db.query(
            'SELECT password_hash, email FROM users WHERE id = $1',
            [userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Utilisateur non trouvé'
            });
        }

        const user = result.rows[0];

        // Vérifier le mot de passe pour les comptes non-OAuth
        if (user.password_hash && password) {
            const isPasswordValid = await bcrypt.compare(password, user.password_hash);
            if (!isPasswordValid) {
                logger.security('Tentative de suppression de compte avec mot de passe incorrect', {
                    userId,
                    ip: req.ip
                });
                
                return res.status(401).json({
                    error: 'Mot de passe incorrect'
                });
            }
        }

        // Transaction pour supprimer toutes les données de l'utilisateur
        await db.transaction(async (client) => {
            // Supprimer dans l'ordre des dépendances
            await client.query('DELETE FROM user_sessions WHERE user_id = $1', [userId]);
            await client.query('DELETE FROM tasks WHERE user_id = $1', [userId]);
            await client.query('DELETE FROM categories WHERE user_id = $1', [userId]);
            await client.query('DELETE FROM users WHERE id = $1', [userId]);
        });

        // Nettoyer le cache
        await Promise.all([
            cache.del(`user_categories:${userId}`),
            cache.del(`user_stats:${userId}`)
        ]);

        logger.security('Compte utilisateur supprimé', {
            userId,
            email: user.email,
            ip: req.ip
        });

        res.json({
            message: 'Compte supprimé avec succès'
        });

    } catch (error) {
        logger.error('Erreur lors de la suppression du compte:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer les préférences utilisateur
router.get('/preferences', async (req, res) => {
    try {
        const userId = req.user.id;

        // Pour l'instant, les préférences sont hardcodées
        // En production, vous pourriez avoir une table preferences
        const defaultPreferences = {
            theme: 'system',
            language: 'fr',
            notifications: {
                email: true,
                browser: true,
                deadlines: true,
                dailySummary: false
            },
            dashboard: {
                showStats: true,
                showCalendar: true,
                defaultView: 'list',
                tasksPerPage: 20
            },
            privacy: {
                profilePublic: false,
                showEmail: false
            }
        };

        res.json({
            preferences: defaultPreferences
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération des préférences:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Mettre à jour les préférences utilisateur
router.put('/preferences', async (req, res) => {
    try {
        const userId = req.user.id;
        const { preferences } = req.body;

        // Validation basique des préférences
        if (!preferences || typeof preferences !== 'object') {
            return res.status(400).json({
                error: 'Préférences invalides'
            });
        }

        // TODO: Sauvegarder en base ou dans Redis
        // Pour l'instant, on simule la sauvegarde

        logger.api('Préférences utilisateur mises à jour', {
            userId,
            keys: Object.keys(preferences)
        });

        res.json({
            message: 'Préférences mises à jour avec succès',
            preferences
        });

    } catch (error) {
        logger.error('Erreur lors de la mise à jour des préférences:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer les données d'export de l'utilisateur
router.get('/export', async (req, res) => {
    try {
        const userId = req.user.id;

        // Récupérer toutes les données utilisateur
        const [userResult, tasksResult, categoriesResult] = await Promise.all([
            db.query('SELECT id, email, first_name, last_name, created_at FROM users WHERE id = $1', [userId]),
            db.query('SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at', [userId]),
            db.query('SELECT * FROM categories WHERE user_id = $1 ORDER BY created_at', [userId])
        ]);

        const exportData = {
            exportDate: new Date().toISOString(),
            user: userResult.rows[0],
            tasks: tasksResult.rows,
            categories: categoriesResult.rows,
            stats: {
                totalTasks: tasksResult.rows.length,
                completedTasks: tasksResult.rows.filter(t => t.is_completed).length,
                categoriesCount: categoriesResult.rows.length
            }
        };

        logger.api('Données utilisateur exportées', {
            userId,
            tasksCount: tasksResult.rows.length,
            categoriesCount: categoriesResult.rows.length
        });

        res.setHeader('Content-Disposition', 'attachment; filename=mes-donnees-todoapp.json');
        res.setHeader('Content-Type', 'application/json');
        res.json(exportData);

    } catch (error) {
        logger.error('Erreur lors de l\'export des données:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer les statistiques détaillées de l'utilisateur
router.get('/statistics', async (req, res) => {
    try {
        const userId = req.user.id;
        const { period = '30' } = req.query;

        const days = parseInt(period);
        if (isNaN(days) || days < 1 || days > 365) {
            return res.status(400).json({
                error: 'Période invalide (1-365 jours)'
            });
        }

        // Statistiques générales
        const generalStats = await db.query(`
            SELECT 
                COUNT(*) as total_tasks,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed_tasks,
                COUNT(CASE WHEN is_completed = FALSE THEN 1 END) as pending_tasks,
                COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '${days} days' THEN 1 END) as tasks_created_period,
                COUNT(CASE WHEN completed_at >= CURRENT_DATE - INTERVAL '${days} days' THEN 1 END) as tasks_completed_period,
                AVG(CASE WHEN is_completed = TRUE THEN EXTRACT(EPOCH FROM (completed_at - created_at))/86400 END) as avg_completion_days
            FROM tasks
            WHERE user_id = $1
        `, [userId]);

        // Productivité par jour
        const dailyProductivity = await db.query(`
            SELECT 
                DATE(completed_at) as date,
                COUNT(*) as completed_count
            FROM tasks
            WHERE user_id = $1 
              AND completed_at >= CURRENT_DATE - INTERVAL '${days} days'
              AND completed_at IS NOT NULL
            GROUP BY DATE(completed_at)
            ORDER BY date
        `, [userId]);

        // Répartition par catégorie
        const categoryDistribution = await db.query(`
            SELECT 
                category,
                COUNT(*) as total,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed,
                ROUND(COUNT(CASE WHEN is_completed = TRUE THEN 1 END) * 100.0 / COUNT(*), 2) as completion_rate
            FROM tasks
            WHERE user_id = $1
            GROUP BY category
            ORDER BY total DESC
        `, [userId]);

        // Répartition par priorité
        const priorityDistribution = await db.query(`
            SELECT 
                priority,
                COUNT(*) as total,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed
            FROM tasks
            WHERE user_id = $1
            GROUP BY priority
            ORDER BY priority DESC
        `, [userId]);

        const stats = generalStats.rows[0];

        logger.api('Statistiques utilisateur récupérées', {
            userId,
            period: days
        });

        res.json({
            period: days,
            general: {
                ...stats,
                avgCompletionDays: parseFloat(stats.avg_completion_days) || 0,
                completionRate: stats.total_tasks > 0 
                    ? ((stats.completed_tasks / stats.total_tasks) * 100).toFixed(2)
                    : 0
            },
            dailyProductivity: dailyProductivity.rows,
            categoryDistribution: categoryDistribution.rows,
            priorityDistribution: priorityDistribution.rows
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération des statistiques:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer l'activité récente de l'utilisateur
router.get('/activity', async (req, res) => {
    try {
        const userId = req.user.id;
        const { limit = 20 } = req.query;

        const activities = await db.query(`
            SELECT 
                'task_created' as type,
                title as task_title,
                category,
                created_at as timestamp,
                id as task_id
            FROM tasks
            WHERE user_id = $1
            
            UNION ALL
            
            SELECT 
                'task_completed' as type,
                title as task_title,
                category,
                completed_at as timestamp,
                id as task_id
            FROM tasks
            WHERE user_id = $1 AND completed_at IS NOT NULL
            
            ORDER BY timestamp DESC
            LIMIT $2
        `, [userId, parseInt(limit)]);

        logger.api('Activité utilisateur récupérée', {
            userId,
            count: activities.rows.length
        });

        res.json({
            activities: activities.rows
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération de l\'activité:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

module.exports = router;