exports.openAccountPageController = (req, res) => {
  const isAuthed = Boolean(req.session?.isLoggedIn && req.session?.user?.id);
  if (isAuthed) {
    const isAdmin = req.session?.user?.role === "admin";
    return res.redirect(302, isAdmin ? "/admin/portal" : "/portal/accounts");
  }
  return res.redirect(302, "/sign-up");
};