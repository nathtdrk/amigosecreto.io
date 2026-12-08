# Amigo Secreto Familiar (Versión Nube 24/7 Gratuita)

Aplicación web para intercambio de Amigo Secreto lista para desplegar gratis en **Render** + **Neon** (o **Supabase**) sin perder datos ni fotos al reiniciarse.

## Despliegue gratuito paso a paso

### 1. Crear la base de datos gratuita (Neon o Supabase)
1. Crea una cuenta gratis en [Neon](https://neon.tech) o [Supabase](https://supabase.com) y crea un proyecto nuevo.
2. Copia la cadena de conexión **PostgreSQL URI** (`DATABASE_URL`), algo como:
   `postgresql://usuario:password@host/neondb?sslmode=require`

### 2. Subir este proyecto a GitHub
1. Sube todos los archivos de esta carpeta a la **raíz** de tu repositorio de GitHub (`server.js`, `package.json`, `schema.sql` y la carpeta `public/`).

### 3. Publicar gratis en Render.com
1. Entra a [Render](https://render.com) con tu cuenta de GitHub y haz clic en **New + -> Web Service**.
2. Selecciona tu repositorio y configura:
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free`
3. En la sección **Environment Variables**, agrega:
   - Key: `DATABASE_URL` | Value: *(pega tu enlace de PostgreSQL del paso 1)*
4. Haz clic en **Create Web Service**. En 1–2 minutos te dará tu enlace público (ej. `https://amigosecreto.onrender.com`).

## Acceso inicial
- **Usuario administrador:** `admin`
- **Contraseña:** `admin123`
