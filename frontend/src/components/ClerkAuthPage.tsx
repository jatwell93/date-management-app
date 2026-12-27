import { SignIn, SignUp } from '@clerk/clerk-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

export const responsiveClerkAppearance = {
  variables: {
    colorPrimary: 'oklch(51.1% 0.096 186)',
    colorPrimaryForeground: 'oklch(100% 0 0)',
    colorBackground: 'oklch(100% 0 0)',
    colorForeground: 'oklch(20.8% 0.042 266)',
    colorMuted: 'oklch(97% 0.001 106)',
    colorMutedForeground: 'oklch(44.4% 0.011 74)',
    colorNeutral: 'oklch(55% 0.013 58)',
    colorDanger: 'oklch(50.5% 0.213 28)',
    colorSuccess: 'oklch(50.8% 0.118 166)',
    colorWarning: 'oklch(55.5% 0.163 49)',
    borderRadius: '0.375rem',
    fontFamily:
      '"Atkinson Hyperlegible Next", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  elements: {
    rootBox: 'w-full max-w-full',
    cardBox: 'w-full max-w-full',
    card: 'clerk-pharmiq-card w-full max-w-full',
    footerActionLink: 'text-semantic-primary hover:text-semantic-primary-hover',
    formButtonPrimary:
      'bg-semantic-primary text-semantic-primary-foreground hover:bg-semantic-primary-hover focus-visible:ring-semantic-primary/50',
    formFieldInput: 'border-hairline focus:border-semantic-primary focus:ring-semantic-primary/20',
    navbarButton:
      'text-semantic-text-secondary hover:text-semantic-primary aria-selected:text-semantic-primary focus-visible:ring-semantic-primary/50',
    profileSectionPrimaryButton:
      'text-semantic-primary hover:text-semantic-primary-hover focus-visible:ring-semantic-primary/50',
    menuButton: 'focus-visible:ring-semantic-primary/50',
  },
};

export function ClerkSignUpPage() {
  return (
    <div
      data-testid="clerk-auth-shell"
      className="flex items-center justify-center min-h-screen bg-background overflow-x-hidden px-4"
    >
      <div
        data-testid="clerk-auth-card"
        className="clerk-responsive-surface w-full max-w-full sm:max-w-md"
      >
        <Card className="mb-4">
          <CardHeader>
            <CardTitle as="h1" className="text-3xl font-bold text-center font-display">
              Date Management App
            </CardTitle>
            <CardDescription className="text-center">
              Manage inventory dates and compliance in one place.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SignUp
              routing="path"
              path="/sign-up"
              signInUrl="/login"
              fallbackRedirectUrl="/scan"
              appearance={responsiveClerkAppearance}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function ClerkSignInPage() {
  return (
    <div
      data-testid="clerk-auth-shell"
      className="flex items-center justify-center min-h-screen bg-background overflow-x-hidden px-4"
    >
      <div
        data-testid="clerk-auth-card"
        className="clerk-responsive-surface w-full max-w-full sm:max-w-md"
      >
        <Card>
          <CardHeader>
            <CardTitle as="h1" className="text-3xl font-bold text-center font-display">
              Date Management App
            </CardTitle>
            <CardDescription className="text-center">
              Manage inventory dates and compliance in one place.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SignIn
              routing="path"
              path="/login"
              signUpUrl="/sign-up"
              fallbackRedirectUrl="/scan"
              appearance={responsiveClerkAppearance}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
