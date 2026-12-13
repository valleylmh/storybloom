import type { PasswordStrengthLevel } from "./password-rules";

export type AuthLocale = "zh" | "en";

export type AuthErrorContext =
  | "password_login"
  | "otp_send"
  | "otp_verify"
  | "signup_submit"
  | "signup_verify"
  | "signup_resend"
  | "reset_send"
  | "reset_verify"
  | "reset_update";

export function detectAuthLocale(
  pathname?: string | null,
  explicit?: AuthLocale,
): AuthLocale {
  if (explicit) return explicit;
  if (pathname === "/en" || pathname?.startsWith("/en/")) return "en";
  return "zh";
}

export function extractAuthErrorCode(cause: unknown): string | undefined {
  if (!cause || typeof cause !== "object") return undefined;
  if ("code" in cause && typeof cause.code === "string" && cause.code) {
    return cause.code;
  }
  return undefined;
}

export function extractAuthErrorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string") {
    return cause.message;
  }
  return "";
}

export function isRateLimitError(cause: unknown): boolean {
  const code = extractAuthErrorCode(cause);
  const message = extractAuthErrorMessage(cause);
  return (
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    /rate limit|too many requests|for security purposes/i.test(message)
  );
}

export function mapAuthErrorMessage(
  cause: unknown,
  context: AuthErrorContext,
  locale: AuthLocale,
): string {
  const code = extractAuthErrorCode(cause);
  const message = extractAuthErrorMessage(cause);
  const en = locale === "en";

  if (isRateLimitError(cause)) {
    return en
      ? "Too many attempts right now. Please wait a moment and try again."
      : "操作过于频繁，请稍等片刻后再试。";
  }

  if (context === "password_login") {
    if (code === "invalid_credentials" || code === "email_not_confirmed" || /invalid login credentials/i.test(message)) {
      return en
        ? "Email or password didn’t match. You can also sign in with an email code."
        : "邮箱或密码不正确，请检查后再试，或改用邮箱验证码登录。";
    }
    return en
      ? "Couldn’t sign in right now. Please check your connection or use an email code."
      : "暂时无法登录，请检查网络后重试，或改用邮箱验证码登录。";
  }

  if (context === "otp_send" || context === "signup_resend") {
    return en
      ? "Couldn’t send the verification code. Please check your email address and try again."
      : "验证码发送失败，请检查邮箱地址是否正确，或稍后重试。";
  }

  if (context === "signup_submit") {
    if (code === "weak_password" || /password/i.test(message) && /weak|short|character/i.test(message)) {
      return en
        ? "Please choose a stronger password (at least 8 characters, mixing letters and numbers)."
        : "密码强度不足，请使用至少 8 位且包含字母和数字的密码。";
    }
    if (code === "email_address_invalid") {
      return en
        ? "Please enter a valid email address."
        : "请输入有效的邮箱地址。";
    }
    return en
      ? "Couldn’t start sign-up right now. Please check your email and network."
      : "暂时无法完成注册，请检查邮箱和网络后重试。";
  }

  if (context === "reset_send") {
    return en
      ? "Couldn’t send the reset code. Please check your email and try again."
      : "重设验证码暂未发出，请检查邮箱和网络后重试。";
  }

  if (context === "otp_verify" || context === "signup_verify" || context === "reset_verify") {
    if (code === "otp_expired" || /expired/i.test(message)) {
      return en
        ? "This code has expired. Please request a new 6-digit code."
        : "验证码已过期，请点击重新发送获取最新 6 位验证码。";
    }
    return en
      ? "That code is invalid or expired. Please check the latest email or resend."
      : "验证码无效或已过期，请核对最新邮件中的 6 位数字，或重新发送。";
  }

  if (context === "reset_update") {
    if (code === "same_password" || /different from the old password/i.test(message)) {
      return en
        ? "Please choose a new password different from your current one."
        : "新密码不能与原密码相同，请换一个新密码。";
    }
    if (code === "weak_password" || /weak|short/i.test(message)) {
      return en
        ? "Please choose a stronger password (at least 8 characters, mixing letters and numbers)."
        : "密码强度未达标，请换一个至少 8 位、包含字母和数字的新密码。";
    }
    return en
      ? "Couldn’t update your password right now. Please try again."
      : "新密码保存失败，请检查网络后重试。";
  }

  return en ? "Something went wrong. Please try again." : "操作暂未成功，请稍后重试。";
}

export function getAuthCopy(locale: AuthLocale) {
  if (locale === "en") {
    return {
      backHome: "Back to home",
      closeDialog: "Close sign-in dialog",
      brandDefault: "My Account",
      brandFamily: "Family Library",
      kickerDefault: "YOUR STORYBLOOM ACCOUNT",
      kickerFamily: "PRIVATE FAMILY LIBRARY",
      titleDefaultLine1: "Sign in to keep",
      titleDefaultLine2: "your stories with you",
      titleFamilyLine1: "Bring loved ones",
      titleFamilyLine2: "into every story page",
      descDefault: "Use the same email on phone and desktop to sync your storybooks and growth moments.",
      descFamily: "Save family characters once and weave them into new illustrated adventures anytime.",
      modalTitleSignIn: "Sign in to StoryBloom",
      modalTitleSignUp: "Create your StoryBloom account",
      modalTitleReset: "Reset your password",
      modalSubtitleSignIn: "Sync your storybooks, family characters, and growth moments across devices.",
      modalSubtitleSignUp: "Set a password and verify your email with a 6-digit code.",
      modalSubtitleReset: "Verify with a 6-digit email code to set a new password right here.",
      tabSignIn: "Sign in",
      tabSignUp: "Create account",
      tabsAria: "Account mode",
      emailLabel: "Parent email",
      emailPlaceholder: "name@example.com",
      emailInvalid: "Please enter a valid email address.",
      passwordLabel: "Password",
      passwordPlaceholder: "Enter your password",
      newPasswordLabel: "Set password",
      newPasswordPlaceholder: "At least 8 characters",
      resetNewPasswordLabel: "New password",
      showPassword: "Show password",
      hidePassword: "Hide password",
      signInSubmit: "Sign in",
      signInBusy: "Signing in…",
      switchToCode: "Sign in with email code",
      switchToPassword: "Sign in with password",
      forgotPassword: "Forgot password?",
      sendCodeSubmit: "Send 6-digit code",
      sendingCode: "Sending code…",
      otpLoginHint: "We’ll email a 6-digit sign-in code. New emails create an account automatically.",
      signUpSubmit: "Continue & send code",
      signUpBusy: "Sending code…",
      signUpHint: "Next, enter the 6-digit code we send to verify your email.",
      alreadyRegisteredTitle: "This email already has a StoryBloom account",
      alreadyRegisteredBody: "Sign in directly with your password, use a one-time email code, or reset your password.",
      goPasswordLogin: "Use password",
      goOtpLogin: "Use email code",
      goResetPassword: "Reset password",
      resetHeading: "Reset password via email code",
      resetIntro: "Enter your account email and we’ll send a 6-digit verification code.",
      resetSendSubmit: "Send reset code",
      resetBackToLogin: "Back to sign in",
      otpHeadingLogin: "Enter sign-in code",
      otpHeadingSignup: "Verify your email",
      otpHeadingReset: "Verify reset code",
      otpSentPrefix: "We sent a 6-digit code to",
      otpGroupAria: "6-digit email verification code",
      otpDigitAria: (index: number) => `Digit ${index} of 6`,
      otpVerifyButton: "Verify & sign in",
      otpVerifySignupButton: "Verify & create account",
      otpVerifyResetButton: "Verify code",
      otpVerifying: "Verifying…",
      resendReady: "Resend code",
      resendCountdown: (seconds: number) => `Resend in ${seconds}s`,
      changeEmail: "Change email",
      otpSpamHint: "Didn’t see it? Check spam or promotions.",
      resetStep3Heading: "Choose a new password",
      resetStep3Body: "Code verified. Set a new password to finish signing in.",
      resetSaveSubmit: "Save new password & sign in",
      resetSaving: "Saving…",
      signedInAs: "Signed in as",
      signedInFallback: "StoryBloom member",
      continuePrevious: "Continue to page",
      passwordSettings: "Password settings",
      successToast: "Signed in successfully",
      privacyBadge: "P",
      privacyNote: "Family profiles and records stay private under parent control.",
      visualEyebrowDefault: "Create freely, sync when ready",
      visualTitleDefault1: "No barrier to create,",
      visualTitleDefault2: "your account stays optional.",
      visualEyebrowFamily: "Create once, use in every book",
      visualTitleFamily1: "Every new adventure,",
      visualTitleFamily2: "with familiar faces.",
      portraitChild: "Child",
      portraitParent: "Family",
      portraitPet: "Pet",
      ruleMinLength: "At least 8 characters",
      ruleLetterNumber: "Letters & numbers recommended",
      strengthLabel: {
        empty: "",
        weak: "Weak",
        medium: "Good",
        strong: "Strong",
      } as Record<PasswordStrengthLevel, string>,
    };
  }

  return {
    backHome: "返回首页",
    closeDialog: "关闭登录弹窗",
    brandDefault: "我的账户",
    brandFamily: "家庭角色库",
    kickerDefault: "YOUR STORYBLOOM ACCOUNT",
    kickerFamily: "PRIVATE FAMILY LIBRARY",
    titleDefaultLine1: "登录后，继续管理",
    titleDefaultLine2: "属于你的故事",
    titleFamilyLine1: "把最熟悉的人，",
    titleFamilyLine2: "写进每一页故事里",
    descDefault: "用同一邮箱登录手机和电脑，即可跨设备同步你的绘本和成长记录。",
    descFamily: "保存一次家庭角色，以后只用一句话，就能让孩子和家人一起走进新的绘本冒险。",
    modalTitleSignIn: "登录 StoryBloom",
    modalTitleSignUp: "注册 StoryBloom 账号",
    modalTitleReset: "重设登录密码",
    modalSubtitleSignIn: "登录后即可跨设备同步绘本、家庭角色与成长记录。",
    modalSubtitleSignUp: "设置密码并通过 6 位邮箱验证码完成注册。",
    modalSubtitleReset: "输入邮箱收到的 6 位验证码，即可原地设置新密码。",
    tabSignIn: "登录",
    tabSignUp: "注册",
    tabsAria: "登录或注册",
    emailLabel: "家长邮箱",
    emailPlaceholder: "name@example.com",
    emailInvalid: "请输入有效的邮箱地址。",
    passwordLabel: "登录密码",
    passwordPlaceholder: "输入密码",
    newPasswordLabel: "设置密码",
    newPasswordPlaceholder: "至少 8 位字符",
    resetNewPasswordLabel: "新密码",
    showPassword: "显示密码",
    hidePassword: "隐藏密码",
    signInSubmit: "登录",
    signInBusy: "正在登录…",
    switchToCode: "改用邮箱验证码登录",
    switchToPassword: "改用密码登录",
    forgotPassword: "忘记密码？",
    sendCodeSubmit: "获取 6 位验证码",
    sendingCode: "正在发送…",
    otpLoginHint: "输入邮箱即可获取 6 位验证码；未注册邮箱验证后将自动创建账号。",
    signUpSubmit: "下一步 · 发送验证码",
    signUpBusy: "正在发送…",
    signUpHint: "提交后我们会发送 6 位数字验证码到你的邮箱。",
    alreadyRegisteredTitle: "这个邮箱已经注册过 StoryBloom 账号",
    alreadyRegisteredBody: "你可以直接使用密码登录、获取邮箱验证码登录，或通过验证码重设密码。",
    goPasswordLogin: "去密码登录",
    goOtpLogin: "用验证码登录",
    goResetPassword: "忘记密码",
    resetHeading: "通过邮箱验证码重设密码",
    resetIntro: "输入你的账号邮箱，我们会发送 6 位验证码，无需跳转邮件链接即可原地改密。",
    resetSendSubmit: "发送重设验证码",
    resetBackToLogin: "返回登录",
    otpHeadingLogin: "输入登录验证码",
    otpHeadingSignup: "验证你的邮箱",
    otpHeadingReset: "输入重设验证码",
    otpSentPrefix: "已发送 6 位验证码至",
    otpGroupAria: "6 位邮箱验证码",
    otpDigitAria: (index: number) => `第 ${index} 位验证码，共 6 位`,
    otpVerifyButton: "验证并登录",
    otpVerifySignupButton: "验证并完成注册",
    otpVerifyResetButton: "验证验证码",
    otpVerifying: "正在验证…",
    resendReady: "重新发送",
    resendCountdown: (seconds: number) => `${seconds} 秒后可重发`,
    changeEmail: "更换邮箱",
    otpSpamHint: "没有收到？请检查垃圾邮件或广告邮件。",
    resetStep3Heading: "设置新密码",
    resetStep3Body: "邮箱已验证通过，输入新密码后即可完成重设并自动登录。",
    resetSaveSubmit: "保存新密码并登录",
    resetSaving: "正在保存…",
    signedInAs: "已登录为",
    signedInFallback: "StoryBloom 用户",
    continuePrevious: "继续前往原页面",
    passwordSettings: "管理登录密码",
    successToast: "登录成功",
    privacyBadge: "私",
    privacyNote: "家庭资料和成长记录始终由家长私密管理。",
    visualEyebrowDefault: "匿名创作，登录管理",
    visualTitleDefault1: "创作不设门槛，",
    visualTitleDefault2: "账户始终可选。",
    visualEyebrowFamily: "一次创建，反复使用",
    visualTitleFamily1: "每个新故事，",
    visualTitleFamily2: "都有熟悉的人。",
    portraitChild: "孩子",
    portraitParent: "家人",
    portraitPet: "宠物",
    ruleMinLength: "至少 8 位字符",
    ruleLetterNumber: "建议同时包含字母和数字",
    strengthLabel: {
      empty: "",
      weak: "较弱",
      medium: "良好",
      strong: "很强",
    } as Record<PasswordStrengthLevel, string>,
  };
}
