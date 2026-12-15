import {
  Accordion,
  Button,
  Card,
  CheckboxField,
  createDialogController,
  createDOMRenderer,
  createForm,
  createStateScope,
  darkTheme,
  Dialog,
  Form,
  FormCheckboxField,
  FormErrorSummary,
  FormRadioGroup,
  FormStatus,
  FormSubmitButton,
  FormTextField,
  Heading,
  mountReactiveComponent,
  RadioGroup,
  Stack,
  Tabs,
  Text,
  ThemeProvider
} from "../../src/index.js";

const submitted = [];
const form = createForm({
  initialValues: {
    email: "",
    acceptedTerms: false,
    plan: "starter"
  },
  onSubmit(values) {
    submitted.push(values);
    window.__vundekaSubmitted = values;
  }
});
const emailField = form.registerField("email", {
  label: "Email address",
  required: true,
  validate(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      ? null
      : "Enter a valid email address";
  }
});
const termsField = form.registerField("acceptedTerms", {
  label: "Terms",
  required: true,
  requiredMessage: "You must accept the terms"
});
const planField = form.registerField("plan", {
  label: "Plan",
  required: true
});

const state = createStateScope();
state.register("signup", form);

function AdvancedDemo({ formState }) {
  const errors = { ...formState.errors };
  if (formState.formError) errors.__form = formState.formError;

  const signupForm = Form({
    document,
    id: "signup-form",
    form,
    children: [
      FormTextField({
        document,
        id: "signup-email",
        name: "email",
        label: "Email address",
        type: "email",
        description: "We will use this for account updates.",
        field: emailField
      }),
      FormCheckboxField({
        document,
        id: "signup-terms",
        name: "acceptedTerms",
        label: "I accept the terms of service",
        field: termsField
      }),
      FormRadioGroup({
        document,
        id: "signup-plan",
        name: "plan",
        label: "Choose a plan",
        options: [
          { value: "starter", label: "Starter" },
          { value: "pro", label: "Professional" },
          { value: "business", label: "Business" }
        ],
        field: planField
      }),
      FormErrorSummary({
        document,
        id: "signup-errors",
        errors,
        fieldIds: {
          email: "signup-email",
          acceptedTerms: "signup-terms",
          plan: "signup-plan"
        }
      }),
      FormStatus({ document, state: formState }),
      FormSubmitButton({
        document,
        id: "signup-submit",
        state: formState,
        children: "Create account"
      })
    ]
  });

  const tabs = Tabs({
    document,
    id: "account-tabs",
    label: "Account sections",
    tabs: [
      {
        id: "overview",
        label: "Overview",
        content: Card({
          document,
          children: Text({ document, children: "Your account overview" })
        })
      },
      {
        id: "reports",
        label: "Reports",
        content: Card({
          document,
          children: Text({ document, children: "Your reports are ready" })
        })
      },
      {
        id: "help",
        label: "Help",
        content: Card({
          document,
          children: Text({ document, children: "Help and support" })
        })
      }
    ],
    onChange(id) { window.__vundekaActiveTab = id; }
  });

  const accordion = Accordion({
    document,
    id: "account-accordion",
    multiple: false,
    items: [
      { id: "security", title: "Security", content: "Security settings and account protection." },
      { id: "privacy", title: "Privacy", content: "Privacy and notification preferences." }
    ]
  });

  const dialog = Dialog({
    document,
    id: "help-dialog",
    title: "Help centre",
    description: "This dialog traps keyboard focus until it is closed.",
    onClose(reason) {
      window.__vundekaDialogButtonClose = reason;
      window.__vundekaDialog?.close();
    },
    children: Text({ document, children: "Contact the Vundeka support team." })
  });

  return ThemeProvider({
    document,
    theme: darkTheme,
    id: "advanced-theme",
    children: Stack({
      document,
      gap: "1rem",
      children: [
        Heading({ document, level: 1, children: "Vundeka account setup" }),
        signupForm,
        Heading({ document, level: 2, children: "Workspace" }),
        tabs,
        accordion,
        Button({
          document,
          id: "open-help",
          children: "Open help",
          onClick() { window.__vundekaDialog?.open(); }
        }),
        dialog
      ]
    })
  });
}

const root = document.querySelector("#app");
const renderer = createDOMRenderer({ document });
const view = await mountReactiveComponent({
  renderer,
  component: AdvancedDemo,
  root,
  state,
  bindings: {
    formState: {
      store: "signup",
      select: value => value
    }
  }
});

window.__vundekaDialog = createDialogController(
  document.querySelector('[data-vdk-dialog="help-dialog"]'),
  {
    trigger: document.getElementById("open-help"),
    onClose(reason) { window.__vundekaDialogCloseReason = reason; }
  }
);
window.__vundekaReady = true;
window.__vundekaFixture = {
  form,
  view,
  state,
  submitted,
  get listenerCount() { return form.getState().isSubmitting ? 1 : 0; },
  async dispose() {
    window.__vundekaDialog.dispose();
    await view.dispose();
    state.dispose();
    form.dispose();
  }
};
