const path = require('path');
const express = require('express');
const { body } = require('express-validator');
const rootdir = require('../utils/pathutils');
const getContactPage = require(path.join(rootdir, 'controllers', 'contact'));
const { contactLimiter } = require(path.join(rootdir, 'middleware', 'rateLimiters'));

const {
  validatePersonName,
  validateEmailStrict,
  sanitizeStrictText,
} = require(path.join(rootdir, 'utils', 'inputSanitizer'));

const contactValidationRules = [
  body('name')
    .custom((val) => {
      const check = validatePersonName(val);
      if (!check.valid) throw new Error('Please enter a valid full name (2–80 letters).');
      return true;
    })
    .customSanitizer((val) => validatePersonName(val).value),
  body('email')
    .custom((val) => {
      const check = validateEmailStrict(val);
      if (!check.valid) throw new Error('Please enter a valid email address.');
      return true;
    })
    .customSanitizer((val) => validateEmailStrict(val).value),
  body('subject')
    .custom((val) => {
      const check = sanitizeStrictText(val, { min: 2, max: 120, allowNewlines: false });
      if (!check.valid) throw new Error(check.reason || 'Please enter a valid subject.');
      return true;
    })
    .customSanitizer((val) => sanitizeStrictText(val, { min: 2, max: 120, allowNewlines: false }).value),
  body('message')
    .custom((val) => {
      const check = sanitizeStrictText(val, { min: 5, max: 3000, allowNewlines: true });
      if (!check.valid) throw new Error(check.reason || 'Please enter a valid message.');
      return true;
    })
    .customSanitizer((val) => sanitizeStrictText(val, { min: 5, max: 3000, allowNewlines: true }).value),
];

const contactPageRouter = express.Router();
contactPageRouter.get('/contact', getContactPage.contactPageController);
contactPageRouter.post(
  '/contact',
  contactLimiter,
  contactValidationRules,
  getContactPage.postContactController
);

module.exports = contactPageRouter;