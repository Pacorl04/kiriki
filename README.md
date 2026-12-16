# Kiriki azul

Juego de dados Kiriki multijugador (hasta 20 jugadores) con Node.js + Socket.IO.

## Probar en local
    npm install
    npm start        # http://localhost:3000

## Desplegar en Render
1. Sube esta carpeta a un repositorio de GitHub.
2. En Render: New > Blueprint (usa `render.yaml`) o New > Web Service con
   Build `npm install` y Start `npm start`.
3. Define la variable de entorno `UPLOAD_PASSWORD` (contraseña para subir emoticonos).

Nota: en el plan gratuito de Render el disco no es permanente; los emoticonos subidos
se pierden al redeplegar o reiniciar. Para conservarlos hace falta un disco persistente
(montarlo y poner `DATA_DIR` apuntando a él) o un almacenamiento externo.

## Variables
- `PORT` (la pone Render)
- `UPLOAD_PASSWORD` (por defecto la acordada)
- `DATA_DIR` carpeta donde se guardan los emoticonos (por defecto `./data`)
