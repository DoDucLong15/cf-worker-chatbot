import { loginWithGoogle, type FirebaseWebConfig } from "../lib/firebase";

export default function LoginPage({ cfg }: { cfg: FirebaseWebConfig }) {
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h1 className="h1">Sign in</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Use Google (Firebase Auth). Your profile and limits sync from Firestore via the Worker.
      </p>
      <button className="btn btn-primary" type="button" onClick={() => loginWithGoogle(cfg)}>
        Continue with Google
      </button>
    </div>
  );
}
