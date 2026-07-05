module.exports = function requireRole(...roles) {
  return (req, res, next) => {
    const role = req.user && req.user.role;
    if (!role) return res.status(401).json({ error: 'not authenticated' });
    if (!roles.includes(role)) {
      return res.status(403).json({ error: 'forbidden: requires ' + roles.join('/') });
    }
    next();
  };
};
