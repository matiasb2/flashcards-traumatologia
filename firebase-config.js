// Configuración de Firebase para cuentas individuales con Google Sign-In + Firestore.
// Reemplaza los valores de abajo con los de tu proyecto en https://console.firebase.google.com/
// (Configuración del proyecto -> Tus apps -> App web).
// Mientras estos valores sean de ejemplo ("YOUR_..."), la app funcionará en modo local offline.

export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
};

export function isFirebaseConfigured() {
  return (
    firebaseConfig &&
    typeof firebaseConfig.apiKey === "string" &&
    firebaseConfig.apiKey.length > 10 &&
    !firebaseConfig.apiKey.startsWith("YOUR_") &&
    !firebaseConfig.projectId.startsWith("YOUR_")
  );
}
