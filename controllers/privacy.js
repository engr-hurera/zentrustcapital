exports.privacyPageController = (req, res, next) => {
    const brand = res.locals.siteName ? ` — ${res.locals.siteName}` : '';
    res.render('privacy', { currentPage: 'privacy', title: `Privacy Policy${brand}`, isLoggedIn: req.isLoggedIn });
};