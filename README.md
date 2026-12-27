# Flashcards Traumatología (PWA + Google Sign-In)

Aplicación web progresiva (PWA) instalable desde Chrome en Android/escritorio, con las **1.232 preguntas únicas** consolidadas (`questions.json`), funcionamiento offline mediante Service Worker y soporte para **cuentas individuales verificadas con Google** (Firebase Auth + Cloud Firestore).

## Estructura del repositorio
- `index.html`, `styles.css`, `app.js`: interfaz móvil y lógica de estudio/sincronización.
- `questions.json`: banco consolidado (Rodilla, Cadera, Tobillo y Pie, Pierna/Pilón Tibial, Principios AO, Rodilla Pediátrica).
- `firebase-config.js`: credenciales de tu proyecto Firebase.
- `firestore.rules`: reglas de seguridad para que cada usuario solo acceda a su propio progreso.
- `manifest.json`, `sw.js`, `icons/`: configuración PWA instalable y caché offline.
- `.github/workflows/deploy.yml`: publicación automática en GitHub Pages.

## 1. Publicar en GitHub Pages (gratis, con HTTPS)
1. Crea un repositorio nuevo en GitHub (por ejemplo `flashcards-traumatologia`).
2. Sube todo el contenido de esta carpeta a la rama `main` (puede ser arrastrando archivos en GitHub o vía `git push`).
3. En GitHub ve a **Settings → Pages**:
   - **Source:** `GitHub Actions` (o `Deploy from a branch` → `main` / `/root`).
4. En ~1 minuto tendrás tu URL HTTPS lista:
   `https://<tu-usuario>.github.io/flashcards-traumatologia/`

## 2. Activar cuentas individuales con Google (Firebase, plan gratuito Spark)
1. Entra a [Firebase Console](https://console.firebase.google.com/) y crea un proyecto nuevo.
2. En el menú izquierdo ve a **Build → Authentication → Get started**:
   - Activa el proveedor **Google**, elige un correo de soporte y guarda.
   - En la pestaña **Settings → Authorized domains**, agrega `<tu-usuario>.github.io` (sin `https://` ni barra final).
3. En **Build → Firestore Database → Create database**:
   - Crea la base en modo **Production** (elige región cercana, p. ej. `southamerica-east1` São Paulo).
   - Ve a la pestaña **Rules**, pega el contenido de `firestore.rules` y pulsa **Publish**.
4. Ve a **Project settings (⚙️) → General → Your apps → Web (`</>`)**:
   - Registra la app y copia el objeto `firebaseConfig`.
5. Abre `firebase-config.js` en tu repositorio de GitHub, reemplaza los valores `"YOUR_..."` y haz **Commit**.

> Mientras `firebase-config.js` mantenga los valores de ejemplo, la app seguirá funcionando en **modo local offline** guardando el progreso en el dispositivo.

## 3. Instalar en Android con Chrome
1. Abre tu URL de GitHub Pages en **Google Chrome**.
2. Toca el botón **Instalar app** dentro de la interfaz (o menú `⋮` → **Instalar aplicación / Agregar a pantalla principal**).
3. Inicia sesión con tu cuenta de Google para sincronizar tu historial, erradas y rachas entre teléfono y computador.
