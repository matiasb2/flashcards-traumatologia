// Configuración de Firebase para cuentas individuales con Google Sign-In + Firestore.
// Reemplaza los valores de abajo con los de tu proyecto en https://console.firebase.google.com/
// (Configuración del proyecto -> Tus apps -> App web).
// Mientras estos valores sean de ejemplo ("YOUR_..."), la app funcionará en modo local offline.

export const firebaseConfig = {
  apiKey: "AIzaSyACs7HbtxroZkWmMqzSp30h7FlNLUyiKQk",
  authDomain: "flashcards-traumatologia.firebaseapp.com",
  projectId: "flashcards-traumatologia",
  storageBucket: "flashcards-traumatologia.firebasestorage.app",
  messagingSenderId: "883425721463",
  appId: "1:883425721463:web:e5aa224300578036ceda72"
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
