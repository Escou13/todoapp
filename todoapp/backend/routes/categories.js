const express = require('express');
const { body, validationResult } = require('express-validator');
const { db, cache } = require('../config/database');
const logger = require('../config/logger');

const router = express.Router();

// Validation des données de catégorie
const categoryValidation = [
    body('name')
        .trim()
        .isLength({ min: 1, max: 100 })
        .withMessage('Nom de catégorie requis (max 100 caractères)')
        .matches(/^[a-zA-Z0-9àâäéèêëïîôöùûüÿç\s\-_]+$/)
        .withMessage('Nom de catégorie invalide (caractères alphanumériques uniquement)'),
    body('icon')
        .optional()
        .trim()
        .isLength({ min: 1, max: 50 })
        .withMessage('Icône invalide'),
    body('color')
        .matches(/^#[0-9A-F]{6}$/i)
        .withMessage('Couleur invalide (format hex requis)')
];

// Récupérer toutes les catégories de l'utilisateur
router.get('/', async (req, res) => {
    try {
        const userId = req.user.id;

        // Vérifier le cache d'abord
        const cacheKey = `user_categories:${userId}`;
        const cachedCategories = await cache.get(cacheKey);
        
        if (cachedCategories) {
            return res.json({
                categories: cachedCategories
            });
        }

        // Récupérer les catégories avec le nombre de tâches
        const result = await db.query(`
            SELECT 
                c.id,
                c.name,
                c.icon,
                c.color,
                c.is_system,
                c.created_at,
                COUNT(t.id) as task_count,
                COUNT(CASE WHEN t.is_completed = FALSE THEN 1 END) as pending_count
            FROM categories c
            LEFT JOIN tasks t ON c.name = t.category AND t.user_id = c.user_id
            WHERE c.user_id = $1
            GROUP BY c.id, c.name, c.icon, c.color, c.is_system, c.created_at
            ORDER BY c.is_system DESC, c.name ASC
        `, [userId]);

        const categories = result.rows.map(row => ({
            id: row.id,
            name: row.name,
            icon: row.icon,
            color: row.color,
            isSystem: row.is_system,
            taskCount: parseInt(row.task_count),
            pendingCount: parseInt(row.pending_count),
            createdAt: row.created_at
        }));

        // Mettre en cache pour 10 minutes
        await cache.set(cacheKey, categories, 600);

        logger.api('Catégories récupérées', {
            userId,
            count: categories.length
        });

        res.json({
            categories
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération des catégories:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer une catégorie spécifique
router.get('/:categoryId', async (req, res) => {
    try {
        const { categoryId } = req.params;
        const userId = req.user.id;

        const result = await db.query(`
            SELECT 
                c.id,
                c.name,
                c.icon,
                c.color,
                c.is_system,
                c.created_at,
                COUNT(t.id) as task_count,
                COUNT(CASE WHEN t.is_completed = FALSE THEN 1 END) as pending_count
            FROM categories c
            LEFT JOIN tasks t ON c.name = t.category AND t.user_id = c.user_id
            WHERE c.id = $1 AND c.user_id = $2
            GROUP BY c.id, c.name, c.icon, c.color, c.is_system, c.created_at
        `, [categoryId, userId]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Catégorie non trouvée'
            });
        }

        const category = result.rows[0];

        res.json({
            category: {
                id: category.id,
                name: category.name,
                icon: category.icon,
                color: category.color,
                isSystem: category.is_system,
                taskCount: parseInt(category.task_count),
                pendingCount: parseInt(category.pending_count),
                createdAt: category.created_at
            }
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération de la catégorie:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Créer une nouvelle catégorie
router.post('/', categoryValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const userId = req.user.id;
        const { name, icon = '📋', color } = req.body;

        // Vérifier que le nom n'existe pas déjà pour cet utilisateur
        const existingCategory = await db.query(
            'SELECT id FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2)',
            [userId, name]
        );

        if (existingCategory.rows.length > 0) {
            return res.status(409).json({
                error: 'Une catégorie avec ce nom existe déjà'
            });
        }

        // Créer la catégorie
        const newCategory = await db.insertAndReturn('categories', {
            user_id: userId,
            name: name.toLowerCase(),
            icon,
            color,
            is_system: false
        });

        // Invalider le cache
        await cache.del(`user_categories:${userId}`);

        logger.api('Catégorie créée', {
            userId,
            categoryId: newCategory.id,
            categoryName: name
        });

        res.status(201).json({
            message: 'Catégorie créée avec succès',
            category: {
                id: newCategory.id,
                name: newCategory.name,
                icon: newCategory.icon,
                color: newCategory.color,
                isSystem: newCategory.is_system,
                taskCount: 0,
                pendingCount: 0,
                createdAt: newCategory.created_at
            }
        });

    } catch (error) {
        logger.error('Erreur lors de la création de la catégorie:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Mettre à jour une catégorie
router.put('/:categoryId', categoryValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const { categoryId } = req.params;
        const userId = req.user.id;
        const { name, icon, color } = req.body;

        // Vérifier que la catégorie appartient à l'utilisateur et n'est pas système
        const existingCategory = await db.query(
            'SELECT * FROM categories WHERE id = $1 AND user_id = $2',
            [categoryId, userId]
        );

        if (existingCategory.rows.length === 0) {
            return res.status(404).json({
                error: 'Catégorie non trouvée'
            });
        }

        const category = existingCategory.rows[0];

        if (category.is_system) {
            return res.status(403).json({
                error: 'Impossible de modifier une catégorie système'
            });
        }

        // Vérifier l'unicité du nom si modifié
        if (name && name.toLowerCase() !== category.name) {
            const nameCheck = await db.query(
                'SELECT id FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id != $3',
                [userId, name, categoryId]
            );

            if (nameCheck.rows.length > 0) {
                return res.status(409).json({
                    error: 'Une catégorie avec ce nom existe déjà'
                });
            }
        }

        // Préparer les mises à jour
        const updates = {};
        if (name) updates.name = name.toLowerCase();
        if (icon) updates.icon = icon;
        if (color) updates.color = color;

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                error: 'Aucune donnée à mettre à jour'
            });
        }

        // Transaction pour mettre à jour la catégorie et les tâches associées
        await db.transaction(async (client) => {
            // Mettre à jour la catégorie
            const updatedCategory = await client.query(`
                UPDATE categories 
                SET ${Object.keys(updates).map((key, index) => `${key} = $${index + 3}`).join(', ')}
                WHERE id = $1 AND user_id = $2
                RETURNING *
            `, [categoryId, userId, ...Object.values(updates)]);

            // Si le nom a changé, mettre à jour les tâches
            if (updates.name && updates.name !== category.name) {
                await client.query(
                    'UPDATE tasks SET category = $1 WHERE user_id = $2 AND category = $3',
                    [updates.name, userId, category.name]
                );
            }

            return updatedCategory.rows[0];
        });

        // Invalider les caches
        await Promise.all([
            cache.del(`user_categories:${userId}`),
            cache.del(`user_stats:${userId}`)
        ]);

        logger.api('Catégorie mise à jour', {
            userId,
            categoryId,
            updates: Object.keys(updates)
        });

        res.json({
            message: 'Catégorie mise à jour avec succès'
        });

    } catch (error) {
        logger.error('Erreur lors de la mise à jour de la catégorie:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Supprimer une catégorie
router.delete('/:categoryId', async (req, res) => {
    try {
        const { categoryId } = req.params;
        const userId = req.user.id;
        const { moveTasksTo } = req.query;

        // Vérifier que la catégorie appartient à l'utilisateur
        const existingCategory = await db.query(`
            SELECT c.*, COUNT(t.id) as task_count
            FROM categories c
            LEFT JOIN tasks t ON c.name = t.category AND t.user_id = c.user_id
            WHERE c.id = $1 AND c.user_id = $2
            GROUP BY c.id, c.name, c.icon, c.color, c.is_system, c.created_at
        `, [categoryId, userId]);

        if (existingCategory.rows.length === 0) {
            return res.status(404).json({
                error: 'Catégorie non trouvée'
            });
        }

        const category = existingCategory.rows[0];
        const taskCount = parseInt(category.task_count);

        if (category.is_system) {
            return res.status(403).json({
                error: 'Impossible de supprimer une catégorie système'
            });
        }

        // Si la catégorie contient des tâches
        if (taskCount > 0) {
            if (!moveTasksTo) {
                return res.status(400).json({
                    error: 'Cette catégorie contient des tâches. Spécifiez une catégorie de destination avec le paramètre moveTasksTo',
                    taskCount
                });
            }

            // Vérifier que la catégorie de destination existe
            const destinationCategory = await db.query(
                'SELECT name FROM categories WHERE user_id = $1 AND name = $2',
                [userId, moveTasksTo]
            );

            if (destinationCategory.rows.length === 0) {
                return res.status(400).json({
                    error: 'Catégorie de destination invalide'
                });
            }
        }

        // Transaction pour supprimer la catégorie et déplacer les tâches
        await db.transaction(async (client) => {
            // Déplacer les tâches si nécessaire
            if (taskCount > 0 && moveTasksTo) {
                await client.query(
                    'UPDATE tasks SET category = $1 WHERE user_id = $2 AND category = $3',
                    [moveTasksTo, userId, category.name]
                );
            }

            // Supprimer la catégorie
            await client.query(
                'DELETE FROM categories WHERE id = $1 AND user_id = $2',
                [categoryId, userId]
            );
        });

        // Invalider les caches
        await Promise.all([
            cache.del(`user_categories:${userId}`),
            cache.del(`user_stats:${userId}`)
        ]);

        logger.api('Catégorie supprimée', {
            userId,
            categoryId,
            categoryName: category.name,
            taskCount,
            movedTo: moveTasksTo
        });

        res.json({
            message: 'Catégorie supprimée avec succès',
            tasksMoved: taskCount,
            movedTo: moveTasksTo
        });

    } catch (error) {
        logger.error('Erreur lors de la suppression de la catégorie:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer les statistiques d'une catégorie
router.get('/:categoryId/stats', async (req, res) => {
    try {
        const { categoryId } = req.params;
        const userId = req.user.id;

        // Vérifier que la catégorie appartient à l'utilisateur
        const categoryCheck = await db.query(
            'SELECT name FROM categories WHERE id = $1 AND user_id = $2',
            [categoryId, userId]
        );

        if (categoryCheck.rows.length === 0) {
            return res.status(404).json({
                error: 'Catégorie non trouvée'
            });
        }

        const categoryName = categoryCheck.rows[0].name;

        // Statistiques détaillées
        const stats = await db.query(`
            SELECT 
                COUNT(*) as total_tasks,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed_tasks,
                COUNT(CASE WHEN is_completed = FALSE THEN 1 END) as pending_tasks,
                COUNT(CASE WHEN priority = 4 AND is_completed = FALSE THEN 1 END) as urgent_tasks,
                COUNT(CASE WHEN deadline < CURRENT_DATE AND is_completed = FALSE THEN 1 END) as overdue_tasks,
                AVG(CASE WHEN is_completed = TRUE THEN EXTRACT(EPOCH FROM (completed_at - created_at))/86400 END) as avg_completion_days
            FROM tasks
            WHERE user_id = $1 AND category = $2
        `, [userId, categoryName]);

        // Évolution mensuelle
        const monthlyStats = await db.query(`
            SELECT 
                DATE_TRUNC('month', created_at) as month,
                COUNT(*) as created_count,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed_count
            FROM tasks
            WHERE user_id = $1 AND category = $2
              AND created_at >= CURRENT_DATE - INTERVAL '12 months'
            GROUP BY DATE_TRUNC('month', created_at)
            ORDER BY month
        `, [userId, categoryName]);

        logger.api('Statistiques de catégorie récupérées', {
            userId,
            categoryId,
            categoryName
        });

        res.json({
            category: categoryName,
            stats: {
                ...stats.rows[0],
                avgCompletionDays: parseFloat(stats.rows[0].avg_completion_days) || 0
            },
            monthlyTrend: monthlyStats.rows
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération des statistiques de catégorie:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Réinitialiser les catégories par défaut
router.post('/reset-defaults', async (req, res) => {
    try {
        const userId = req.user.id;

        const defaultCategories = [
            { name: 'urgent', icon: '🚨', color: '#ef4444' },
            { name: 'journalier', icon: '📅', color: '#3b82f6' },
            { name: 'projet', icon: '💼', color: '#8b5cf6' },
            { name: 'personnel', icon: '👤', color: '#10b981' },
            { name: 'travail', icon: '💻', color: '#f59e0b' },
            { name: 'sante', icon: '🏥', color: '#ec4899' },
            { name: 'loisir', icon: '🎮', color: '#06b6d4' }
        ];

        let createdCount = 0;

        for (const category of defaultCategories) {
            try {
                await db.query(`
                    INSERT INTO categories (user_id, name, icon, color, is_system)
                    VALUES ($1, $2, $3, $4, FALSE)
                    ON CONFLICT (user_id, name) DO NOTHING
                `, [userId, category.name, category.icon, category.color]);
                
                createdCount++;
            } catch (error) {
                // Ignorer les erreurs de conflit (catégorie déjà existante)
                if (!error.message.includes('duplicate key')) {
                    throw error;
                }
            }
        }

        // Invalider le cache
        await cache.del(`user_categories:${userId}`);

        logger.api('Catégories par défaut réinitialisées', {
            userId,
            createdCount
        });

        res.json({
            message: `${createdCount} catégorie(s) par défaut ajoutée(s)`,
            createdCount
        });

    } catch (error) {
        logger.error('Erreur lors de la réinitialisation des catégories:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

module.exports = router;