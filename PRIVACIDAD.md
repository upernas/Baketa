# Política de privacidad de Baketa

**Última actualización: 8 de diciembre de 2026**

> **PENDIENTE DE TU CONFIRMACIÓN.** Antes de publicar, sustituye
> `[NOMBRE DEL DESARROLLADOR]` y `[EMAIL DE CONTACTO]`, y publica este texto en
> una **URL pública** (Google Play la exige), por ejemplo con GitHub Pages.

## Resumen

Baketa **no recoge, almacena ni comparte ningún dato personal**. No tiene
cuentas de usuario, no muestra anuncios, no incluye analítica ni herramientas
de seguimiento, y no envía información a ningún servidor.

## Qué datos trata la aplicación

La aplicación guarda, **solo en el almacenamiento local de tu dispositivo**, la
configuración que tú creas al usarla:

- Tempo, compás, subdivisión, sonidos y patrón del metrónomo.
- Grooves que guardes y tus favoritos.
- Ajustes de la aplicación: tema, atajos, volúmenes, opciones de práctica y del
  afinador (instrumento, afinación, frecuencia de referencia y notación).

Esta información:

- No se envía a ningún servidor ni a terceros.
- No incluye ningún identificador personal ni de publicidad.
- No es accesible para el desarrollador ni para nadie más.
- Se borra al desinstalar la aplicación o con *Ajustes → Restablecer todo*.

Si tienes activada la copia de seguridad de Android en tu cuenta de Google, el
sistema puede incluir estos ajustes en la copia de tu dispositivo. Esa copia la
gestiona Google según su propia política de privacidad; el desarrollador de
Baketa no tiene acceso a ella. Puedes desactivarla en los ajustes del dispositivo.

## Micrófono (afinador)

El afinador usa el micrófono para detectar la nota que tocas o el tono de cada golpe. Solo se pide
permiso cuando pulsas **Empezar a afinar**, nunca al abrir la aplicación, y el
micrófono se cierra al parar el afinador o al salir de su pestaña.

El sonido se analiza **en la memoria del dispositivo, en tiempo real**: no se
graba, no se guarda en ningún archivo y no se envía a ningún sitio. De cada
fragmento de sonido solo se calcula la frecuencia de la nota, que se muestra en
pantalla y se descarta. Puedes retirar el permiso en cualquier momento desde los
ajustes del navegador o del dispositivo; el resto de la aplicación sigue
funcionando igual.

## Permisos

- `INTERNET`: requisito técnico del componente que muestra la interfaz (un
  WebView que carga los archivos incluidos dentro de la propia aplicación).
  **La aplicación no se conecta a internet** y funciona por completo sin conexión.
- `RECORD_AUDIO`: el micrófono del afinador, descrito arriba.
- `MODIFY_AUDIO_SETTINGS`: lo exige el componente de Android que da acceso al
  micrófono; Android lo concede al instalar y no da acceso a ningún dato.

No solicita permisos de cámara, ubicación, contactos, almacenamiento externo ni
el identificador de publicidad.

## Menores de edad

La aplicación es apta para todos los públicos. Como no recoge ningún dato, no
trata información de menores de ninguna forma.

## Servicios de terceros

La aplicación no integra servicios de terceros de analítica, publicidad,
autenticación ni almacenamiento en la nube. Se distribuye a través de Google
Play, que recoge sus propios datos de descarga e instalación según la política
de privacidad de Google.

## Tus derechos

Como no se recoge ningún dato personal, el desarrollador no tiene información
tuya que consultar, rectificar o eliminar. Los datos guardados en tu
dispositivo están bajo tu control y puedes borrarlos cuando quieras.

## Cambios en esta política

Si una versión futura incorporase alguna función que trate datos personales,
esta política se actualizará antes de publicarla, y el cambio se reflejará
también en la sección *Seguridad de los datos* de Google Play.

## Contacto

[NOMBRE DEL DESARROLLADOR] — [EMAIL DE CONTACTO]

---

## English version

Baketa does not collect, store or share any personal data. It has no user
accounts, no ads, no analytics and no tracking, and it never sends information
to any server.

The app stores your own settings (tempo, time signature, sounds, saved grooves,
favourites, preferences) **only in your device's local storage**. This data is
never transmitted, contains no personal or advertising identifiers, and is
deleted when you uninstall the app or use *Settings → Reset everything*.

The tuner uses the microphone to detect the note you play. Permission is only
requested when you tap **Empezar a afinar** (start tuning), never at launch, and
the microphone is closed when you stop the tuner or leave its tab. Sound is
analysed **in the device's memory, in real time**: it is never recorded, saved
or sent anywhere; only the note's frequency is computed, shown and discarded.

Permissions: `INTERNET`, which the WebView needs to render the interface from
files bundled inside the app (**the app makes no network requests** and works
fully offline); `RECORD_AUDIO`, for the tuner; and `MODIFY_AUDIO_SETTINGS`,
required by Android's WebView microphone bridge and granted at install time. It
does not request camera, location, contacts, external storage or advertising ID
permissions.

If Android Backup is enabled on your device, your settings may be included in
your Google account backup, which Google handles under its own privacy policy;
the developer has no access to it.

Contact: [NOMBRE DEL DESARROLLADOR] — [EMAIL DE CONTACTO]
