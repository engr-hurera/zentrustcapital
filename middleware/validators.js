const { check, validationResult } = require("express-validator"); // 1. Added validationResult here

const countryList = require("../helpers/countries");

const validCountryCodes = countryList.map(
  (country) => country.code
);


// ============================================================
// PHONE VALIDATION
// ============================================================
// Import the Google library at the top of your validators.js file
const phoneUtil = require("google-libphonenumber").PhoneNumberUtil.getInstance();
const {
  validatePhoneStrict,
  validateCountryStrict,
} = require("../utils/inputSanitizer");

// ============================================================
// PHONE VALIDATION (Google Enterprise Standard + Strict Allowlist)
// ============================================================

const phoneValidation = check("phone")
  .custom((value, { req }) => {
    const phoneCheck = validatePhoneStrict(value);
    if (!phoneCheck.valid) {
      throw new Error(phoneCheck.reason || "Please enter a valid phone number.");
    }
    const countryCheck = validateCountryStrict(req.body?.country);
    const userSelectedCountry = countryCheck.valid ? countryCheck.value.toUpperCase() : "";

    try {
      if (!userSelectedCountry || !validCountryCodes.includes(userSelectedCountry)) {
        throw new Error("Please select a valid country first.");
      }

      const numberProfile = phoneUtil.parseAndKeepRawInput(phoneCheck.value, userSelectedCountry);
      const isValid = phoneUtil.isValidNumberForRegion(numberProfile, userSelectedCountry);

      if (!isValid) {
        throw new Error("The phone number entered is invalid for the selected country.");
      }

      return true;
    } catch (error) {
      throw new Error(error.message || "Please enter a valid phone number.");
    }
  })
  .customSanitizer((value) => validatePhoneStrict(value).value);

// ============================================================
// COUNTRY VALIDATION
// ============================================================

const countryValidation = check("country")
  .custom((value) => {
    const checkCountry = validateCountryStrict(value);
    if (!checkCountry.valid || !validCountryCodes.includes(checkCountry.value.toUpperCase())) {
      throw new Error("Invalid country selected.");
    }
    return true;
  })
  .customSanitizer((value) => {
    const checkCountry = validateCountryStrict(value);
    return checkCountry.valid ? checkCountry.value.toUpperCase() : "";
  });



// ============================================================
// GOOGLE SIGNUP VALIDATION RESULT MIDDLEWARE
// ============================================================

const googleSignupValidationResult = (req, res, next) => {
  const errors = validationResult(req);
  
  if (!errors.isEmpty()) {
    // 1. Map the validation errors array into an object structure 
    // that matches what your controller and template expect
    const errorMapped = errors.mapped(); 
    
    // 2. Fetch the temporary Google session data
    const googleSignup = req.session.googleSignup;

    // If the session expired or vanished, send them back to login
    if (!googleSignup) {
      return res.redirect("/login");
    }

    // 3. Render using "auth/google-signup" (Fixes your View Lookup Error!)
    return res.status(422).render("auth/google-signup", {
      currentPage: "google-signup",
      title: "Complete Your Account",
      isLoggedIn: false,
      googleSignup,
      countryList, // This comes from your countryList require at top of file
      errors: errorMapped, 
      oldInput: {
        phone: req.body.phone || "",
        country: req.body.country || "",
        terms: req.body.terms === "true"
      }
    });
  }
  
  next();
};



// ============================================================
// EXPORT
// ============================================================

module.exports = {
  phoneValidation,
  countryValidation,
  googleSignupValidationResult, // Now this matches perfectly with your router!
  validCountryCodes,
};
