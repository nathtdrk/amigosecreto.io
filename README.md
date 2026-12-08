# Amigo Secreto

Requiere Node.js 18 o superior.

```bash
npm install
npm start
```

Abre http://localhost:3000 — Administrador inicial: usuario `admin`, contraseña `admin123`.

- La base de datos `amigo_secreto.db` y las tablas se crean solas al iniciar (`schema.sql` sirve para migrar a MySQL).
- Las fotos se guardan en `uploads/`.
- Para que la familia entre desde su celular, usa la IP de tu computadora en la red (ej. `http://192.168.1.50:3000`) o súbelo a un hosting con Node.
- Puerto distinto: `PORT=8080 npm start`.
- Si cambias de equipo, copia `amigo_secreto.db` y `uploads/`.
