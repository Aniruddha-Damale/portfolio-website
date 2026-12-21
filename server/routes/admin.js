const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const db = require('../database');

const authModule = require('../middleware/auth');
const authMiddleware = typeof authModule === 'function'
  ? authModule
  : (authModule.authenticateToken || authModule.auth || authModule.verifyToken || authModule);

const {
  profileUpload,
  projectUpload,
  certificateUpload,
  resumeUpload,
  persistUploadedFile
} = require('./multerConfig');

// Helper to safely delete an uploaded file (from PostgreSQL or disk)
const deleteFile = async (relativeFilePath) => {
  if (!relativeFilePath) return;

  if (db.isPostgres) {
    try {
      await db.deleteUploadedFile(relativeFilePath);
    } catch (err) {
      // Ignore deletion errors
    }
    return;
  }

  const cleanPath = relativeFilePath.startsWith('/') ? relativeFilePath.slice(1) : relativeFilePath;
  const absolutePath = path.resolve(__dirname, '../../public', cleanPath);
  if (fs.existsSync(absolutePath)) {
    try {
      fs.unlinkSync(absolutePath);
    } catch (err) {
      // Ignore deletion errors (e.g. file busy or permissions)
    }
  }
};

// ==========================================
// Public Admin Endpoint: POST /login
// ==========================================
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const admin = await db.get('SELECT * FROM admin_users WHERE username = ?', [username]);
    if (!admin) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const isMatch = bcrypt.compareSync(password, admin.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const token = jwt.sign(
      { id: admin.id, username: admin.username },
      process.env.JWT_SECRET || 'portfolio_jwt_secret_key_change_in_production',
      { expiresIn: '24h' }
    );

    res.json({ token, message: 'Login successful' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Apply Auth Middleware to all routes below
// ==========================================
router.use(authMiddleware);

// ==========================================
// Profile Management
// ==========================================

router.get('/profile', async (req, res) => {
  try {
    const profile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');
    if (!profile) {
      return res.status(404).json({ message: 'Profile not found' });
    }
    res.json(profile);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/profile', profileUpload, async (req, res) => {
  try {
    let profile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');
    const allowedFields = [
      'name', 'title', 'subtitle', 'intro',
      'about_text', 'about_academic', 'about_interests', 'about_goals', 'about_areas',
      'github_url', 'linkedin_url', 'email', 'resume_path'
    ];

    if (!profile) {
      const initialData = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          initialData[field] = req.body[field];
        }
      }
      if (req.file) {
        initialData.profile_image = await persistUploadedFile('profile', req.file);
      }

      const keys = Object.keys(initialData);
      if (keys.length === 0) {
        return res.status(400).json({ error: 'No profile data provided' });
      }

      const columns = [...keys, 'updated_at'].join(', ');
      const placeholders = [...keys.map(() => '?'), "datetime('now')"].join(', ');
      const values = keys.map((k) => initialData[k]);

      await db.run(`INSERT INTO profile (${columns}) VALUES (${placeholders})`, values);
    } else {
      const updates = [];
      const params = [];

      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updates.push(`${field} = ?`);
          params.push(req.body[field]);
        }
      }

      if (req.file) {
        const newImagePath = await persistUploadedFile('profile', req.file);
        updates.push('profile_image = ?');
        params.push(newImagePath);

        if (profile.profile_image) {
          await deleteFile(profile.profile_image);
        }
      }

      if (updates.length > 0) {
        updates.push("updated_at = datetime('now')");
        params.push(profile.id);
        await db.run(`UPDATE profile SET ${updates.join(', ')} WHERE id = ?`, params);
      }
    }

    const updatedProfile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');
    res.json({ success: true, message: 'Profile updated successfully', profile: updatedProfile });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/about', async (req, res) => {
  try {
    const { about_text, about_academic, about_interests, about_goals, about_areas } = req.body;
    let profile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');

    if (!profile) {
      await db.run(
        `INSERT INTO profile (about_text, about_academic, about_interests, about_goals, about_areas, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        [about_text || '', about_academic || '', about_interests || '', about_goals || '', about_areas || '']
      );
    } else {
      const updates = [];
      const params = [];
      const aboutFields = { about_text, about_academic, about_interests, about_goals, about_areas };

      for (const [key, val] of Object.entries(aboutFields)) {
        if (val !== undefined) {
          updates.push(`${key} = ?`);
          params.push(val);
        }
      }

      if (updates.length > 0) {
        updates.push("updated_at = datetime('now')");
        params.push(profile.id);
        await db.run(`UPDATE profile SET ${updates.join(', ')} WHERE id = ?`, params);
      }
    }

    const updatedProfile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');
    res.json({ success: true, message: 'About section updated successfully', profile: updatedProfile });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/social', async (req, res) => {
  try {
    const { github_url, linkedin_url, email } = req.body;
    let profile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');

    if (!profile) {
      await db.run(
        `INSERT INTO profile (github_url, linkedin_url, email, updated_at)
         VALUES (?, ?, ?, datetime('now'))`,
        [github_url || '', linkedin_url || '', email || '']
      );
    } else {
      const updates = [];
      const params = [];
      const socialFields = { github_url, linkedin_url, email };

      for (const [key, val] of Object.entries(socialFields)) {
        if (val !== undefined) {
          updates.push(`${key} = ?`);
          params.push(val);
        }
      }

      if (updates.length > 0) {
        updates.push("updated_at = datetime('now')");
        params.push(profile.id);
        await db.run(`UPDATE profile SET ${updates.join(', ')} WHERE id = ?`, params);
      }
    }

    const updatedProfile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');
    res.json({ success: true, message: 'Social links updated successfully', profile: updatedProfile });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Skills CRUD
// ==========================================

router.get('/skills', async (req, res) => {
  try {
    const skills = await db.all('SELECT * FROM skills ORDER BY sort_order ASC, id ASC');
    res.json(skills);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/skills/:id', async (req, res) => {
  try {
    const skill = await db.get('SELECT * FROM skills WHERE id = ?', [req.params.id]);
    if (!skill) {
      return res.status(404).json({ error: 'Skill not found' });
    }
    res.json(skill);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/skills', async (req, res) => {
  try {
    const { name, category, icon, sort_order } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Skill name is required' });
    }

    const result = await db.run(
      `INSERT INTO skills (name, category, icon, sort_order) VALUES (?, ?, ?, ?)`,
      [name.trim(), category || 'General', icon || '', sort_order !== undefined ? Number(sort_order) : 0]
    );

    const newSkill = await db.get('SELECT * FROM skills WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json(newSkill);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/skills/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM skills WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Skill not found' });
    }

    const { name, category, icon, sort_order } = req.body;
    const updates = [];
    const params = [];

    if (name !== undefined) {
      updates.push('name = ?');
      params.push(name.trim());
    }
    if (category !== undefined) {
      updates.push('category = ?');
      params.push(category);
    }
    if (icon !== undefined) {
      updates.push('icon = ?');
      params.push(icon);
    }
    if (sort_order !== undefined) {
      updates.push('sort_order = ?');
      params.push(Number(sort_order));
    }

    if (updates.length > 0) {
      params.push(id);
      await db.run(`UPDATE skills SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const updatedSkill = await db.get('SELECT * FROM skills WHERE id = ?', [id]);
    res.json(updatedSkill);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/skills/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM skills WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Skill not found' });
    }

    await db.run('DELETE FROM skills WHERE id = ?', [id]);
    res.json({ success: true, message: 'Skill deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Projects CRUD
// ==========================================

router.get('/projects', async (req, res) => {
  try {
    const projects = await db.all('SELECT * FROM projects ORDER BY sort_order ASC, id ASC');
    res.json(projects);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/projects/:id', async (req, res) => {
  try {
    const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/projects', projectUpload, async (req, res) => {
  try {
    const { title, description, technologies, features, github_url, demo_url, sort_order } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Project title is required' });
    }

    const image = req.file ? await persistUploadedFile('projects', req.file) : (req.body.image || null);

    const result = await db.run(
      `INSERT INTO projects (title, description, image, technologies, features, github_url, demo_url, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [
        title.trim(),
        description || '',
        image,
        technologies || '',
        features || '',
        github_url || '',
        demo_url || '',
        sort_order !== undefined ? Number(sort_order) : 0
      ]
    );

    const newProject = await db.get('SELECT * FROM projects WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json(newProject);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/projects/:id', projectUpload, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const { title, description, technologies, features, github_url, demo_url, sort_order } = req.body;
    const updates = [];
    const params = [];

    if (title !== undefined) {
      updates.push('title = ?');
      params.push(title.trim());
    }
    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }
    if (technologies !== undefined) {
      updates.push('technologies = ?');
      params.push(technologies);
    }
    if (features !== undefined) {
      updates.push('features = ?');
      params.push(features);
    }
    if (github_url !== undefined) {
      updates.push('github_url = ?');
      params.push(github_url);
    }
    if (demo_url !== undefined) {
      updates.push('demo_url = ?');
      params.push(demo_url);
    }
    if (sort_order !== undefined) {
      updates.push('sort_order = ?');
      params.push(Number(sort_order));
    }

    if (req.file) {
      const newImagePath = await persistUploadedFile('projects', req.file);
      updates.push('image = ?');
      params.push(newImagePath);

      if (existing.image) {
        await deleteFile(existing.image);
      }
    } else if (req.body.image !== undefined) {
      updates.push('image = ?');
      params.push(req.body.image);
    }

    if (updates.length > 0) {
      updates.push("updated_at = datetime('now')");
      params.push(id);
      await db.run(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const updatedProject = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
    res.json(updatedProject);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/projects/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const project = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    await db.run('DELETE FROM projects WHERE id = ?', [id]);

    if (project.image) {
      await deleteFile(project.image);
    }

    res.json({ success: true, message: 'Project deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Education CRUD
// ==========================================

router.get('/education', async (req, res) => {
  try {
    const education = await db.all('SELECT * FROM education ORDER BY sort_order ASC, id ASC');
    res.json(education);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/education/:id', async (req, res) => {
  try {
    const entry = await db.get('SELECT * FROM education WHERE id = ?', [req.params.id]);
    if (!entry) {
      return res.status(404).json({ error: 'Education entry not found' });
    }
    res.json(entry);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/education', async (req, res) => {
  try {
    const { college, degree, branch, university, academic_year, semester, achievements, sort_order } = req.body;
    if (!college || !degree) {
      return res.status(400).json({ error: 'College and degree are required' });
    }

    const result = await db.run(
      `INSERT INTO education (college, degree, branch, university, academic_year, semester, achievements, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        college,
        degree,
        branch || '',
        university || '',
        academic_year || '',
        semester || '',
        achievements || '',
        sort_order !== undefined ? Number(sort_order) : 0
      ]
    );

    const newEducation = await db.get('SELECT * FROM education WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json(newEducation);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/education/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM education WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Education entry not found' });
    }

    const allowed = ['college', 'degree', 'branch', 'university', 'academic_year', 'semester', 'achievements', 'sort_order'];
    const updates = [];
    const params = [];

    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        params.push(field === 'sort_order' ? Number(req.body[field]) : req.body[field]);
      }
    }

    if (updates.length > 0) {
      params.push(id);
      await db.run(`UPDATE education SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const updatedEducation = await db.get('SELECT * FROM education WHERE id = ?', [id]);
    res.json(updatedEducation);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/education/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM education WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Education entry not found' });
    }

    await db.run('DELETE FROM education WHERE id = ?', [id]);
    res.json({ success: true, message: 'Education entry deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Certificates CRUD
// ==========================================

router.get('/certificates', async (req, res) => {
  try {
    const certificates = await db.all('SELECT * FROM certificates ORDER BY sort_order ASC, id ASC');
    res.json(certificates);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/certificates/:id', async (req, res) => {
  try {
    const cert = await db.get('SELECT * FROM certificates WHERE id = ?', [req.params.id]);
    if (!cert) {
      return res.status(404).json({ error: 'Certificate not found' });
    }
    res.json(cert);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/certificates', certificateUpload, async (req, res) => {
  try {
    const { title, organization, issue_date, description, cert_url, sort_order } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Certificate title is required' });
    }

    const image = req.file ? await persistUploadedFile('certificates', req.file) : (req.body.image || null);

    const result = await db.run(
      `INSERT INTO certificates (title, organization, issue_date, description, image, cert_url, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(),
        organization || '',
        issue_date || '',
        description || '',
        image,
        cert_url || '',
        sort_order !== undefined ? Number(sort_order) : 0
      ]
    );

    const newCert = await db.get('SELECT * FROM certificates WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json(newCert);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/certificates/:id', certificateUpload, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get('SELECT * FROM certificates WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Certificate not found' });
    }

    const { title, organization, issue_date, description, cert_url, sort_order } = req.body;
    const updates = [];
    const params = [];

    if (title !== undefined) {
      updates.push('title = ?');
      params.push(title.trim());
    }
    if (organization !== undefined) {
      updates.push('organization = ?');
      params.push(organization);
    }
    if (issue_date !== undefined) {
      updates.push('issue_date = ?');
      params.push(issue_date);
    }
    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }
    if (cert_url !== undefined) {
      updates.push('cert_url = ?');
      params.push(cert_url);
    }
    if (sort_order !== undefined) {
      updates.push('sort_order = ?');
      params.push(Number(sort_order));
    }

    if (req.file) {
      const newImagePath = await persistUploadedFile('certificates', req.file);
      updates.push('image = ?');
      params.push(newImagePath);

      if (existing.image) {
        await deleteFile(existing.image);
      }
    } else if (req.body.image !== undefined) {
      updates.push('image = ?');
      params.push(req.body.image);
    }

    if (updates.length > 0) {
      params.push(id);
      await db.run(`UPDATE certificates SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const updatedCert = await db.get('SELECT * FROM certificates WHERE id = ?', [id]);
    res.json(updatedCert);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/certificates/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const cert = await db.get('SELECT * FROM certificates WHERE id = ?', [id]);
    if (!cert) {
      return res.status(404).json({ error: 'Certificate not found' });
    }

    await db.run('DELETE FROM certificates WHERE id = ?', [id]);

    if (cert.image) {
      await deleteFile(cert.image);
    }

    res.json({ success: true, message: 'Certificate deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Resume Management
// ==========================================

router.post('/resume', resumeUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No resume file uploaded' });
    }

    const resumePath = await persistUploadedFile('resume', req.file);
    let profile = await db.get('SELECT * FROM profile ORDER BY id ASC LIMIT 1');

    if (!profile) {
      await db.run(
        `INSERT INTO profile (resume_path, updated_at) VALUES (?, datetime('now'))`,
        [resumePath]
      );
    } else {
      if (profile.resume_path) {
        await deleteFile(profile.resume_path);
      }

      await db.run(
        `UPDATE profile SET resume_path = ?, updated_at = datetime('now') WHERE id = ?`,
        [resumePath, profile.id]
      );
    }

    res.json({
      success: true,
      message: 'Resume uploaded successfully',
      resume_path: resumePath
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// Contact Messages Management
// ==========================================

router.get('/messages', async (req, res) => {
  try {
    const messages = await db.all('SELECT * FROM contact_messages ORDER BY created_at DESC');
    res.json(messages);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/messages/:id/read', async (req, res) => {
  try {
    const { id } = req.params;
    const message = await db.get('SELECT * FROM contact_messages WHERE id = ?', [id]);
    if (!message) {
      return res.status(404).json({ error: 'Message not found' });
    }

    await db.run('UPDATE contact_messages SET is_read = 1 WHERE id = ?', [id]);
    res.json({ success: true, message: 'Message marked as read' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/messages/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const message = await db.get('SELECT * FROM contact_messages WHERE id = ?', [id]);
    if (!message) {
      return res.status(404).json({ error: 'Message not found' });
    }

    await db.run('DELETE FROM contact_messages WHERE id = ?', [id]);
    res.json({ success: true, message: 'Message deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
