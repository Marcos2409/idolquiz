# IdolQuiz — MVP Angular 19
## Arranque
Requiere Node.js 22 (22.12 o posterior) y npm.
```
npm install
npm start
```
Abre http://localhost:4200. Para compilar: `npm run build`.

## Uso
Busca el grupo, selecciona el resultado correcto de Wikidata, inicia el test directamente con las fotografías seleccionadas automáticamente. La revisión es opcional. Inicia el test con hasta 20 fotos. Puedes elegir opciones o escribir el nombre. Las aprobaciones se guardan en localStorage.

## Alcance y limitaciones
- Sin backend, claves ni servicios de pago. Necesita conexión a Internet.
- Wikidata P527 (partes/miembros) puede estar incompleto; se filtran entidades humanas y relaciones con fecha de fin. No hay fallback a Wikipedia ni búsqueda inversa todavía.
- Wikimedia Commons: búsqueda textual y propiedad P18. No se usa Pinterest, reconocimiento facial, ni se afirma que las imágenes sean correctas automáticamente.
- Las fotos se sirven desde Commons y se enlaza la página original para consultar créditos y licencia. Revisar requisitos de atribución antes de publicar.
- Filtro heurístico por P18 y coincidencias de nombre en títulos; exclusión de URLs compartidas entre integrantes. No hay medición de precisión ni deduplicación perceptual. La revisión manual es opcional. Los reportes se guardan localmente.
- Prototipo generado sin ejecutar npm install ni probar las APIs en vivo. Puede requerir ajustes según disponibilidad y datos de Wikidata.
