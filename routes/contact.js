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

function isQuickJsonRequest(req) {
  const accept = String(req.headers?.accept || '');
  const requestedWith = String(req.headers?.['x-requested-with'] || '').toLowerCase();
  const source = String(req.body?.source || '').toLowerCase();
  return (
    accept.includes('application/json') ||
    requestedWith === 'fetch' ||
    req.xhr === true ||
    source === 'live_chat_widget'
  );
}

const contactValidationRules = [
  body('name')
    .custom((val, { req }) => {
      const candidate =
        val !== undefined && val !== '' ? val : req.body?.fullName;
      const check = validatePersonName(candidate);
      if (!check.valid) throw new Error('Please enter a valid full name (2–80 letters).');
      return true;
    })
    .customSanitizer((val, { req }) => {
      const candidate =
        val !== undefined && val !== '' ? val : req.body?.fullName;
      return validatePersonName(candidate).value;
    }),
  body('fullName')
    .optional({ values: 'undefined' })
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
    .custom((val, { req }) => {
      const trimmed = val === undefined || val === null ? '' : String(val).trim();
      if (!trimmed && isQuickJsonRequest(req)) {
        return true;
      }
      const check = sanitizeStrictText(val, { min: 2, max: 120, allowNewlines: false });
      if (!check.valid) throw new Error(check.reason || 'Please enter a valid subject.');
      return true;
    })
    .customSanitizer((val, { req }) => {
      const trimmed = val === undefined || val === null ? '' : String(val).trim();
      if (!trimmed && isQuickJsonRequest(req)) {
        return 'Live Chat Inquiry';
      }
      return sanitizeStrictText(val, { min: 2, max: 120, allowNewlines: false }).value;
    }),
  body('message')
    .custom((val, { req }) => {
      const maxLen = isQuickJsonRequest(req) && String(req.body?.source || '') === 'live_chat_widget' ? 1000 : 2000;
      const check = sanitizeStrictText(val, { min: 5, max: maxLen, allowNewlines: true });
      if (!check.valid) throw new Error(check.reason || 'Please enter a valid message.');
      return true;
    })
    .customSanitizer((val, { req }) => {
      const maxLen = isQuickJsonRequest(req) && String(req.body?.source || '') === 'live_chat_widget' ? 1000 : 2000;
      return sanitizeStrictText(val, { min: 5, max: maxLen, allowNewlines: true }).value;
    }),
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