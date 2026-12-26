/// <reference path="../types.d.ts" />

// partners: notes, a picture, and who made / last changed the partner (the Partners page's Overview tab).
// - notes: plain text (links are made clickable on the page, no HTML).
// - picture: one image (PNG, JPEG, WebP, GIF; not SVG: it can hold scripts), up to 5 MB, protected (superusers
//   only, like the whole table). Served by pb_hooks/partners_ui.pb.js.
// - created_by / updated_by: the email of the superuser who made / last changed it, filled in by the Partners page
//   (tenants/api/partner) and by pb_hooks/partners_ui.pb.js for the admin UI and the API. Text, not a relation: it
//   stays when that superuser is deleted. The page shows it only after a click (screen sharing).
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.fields.add(new TextField({ name: "notes", max: 20000 }))
    partners.fields.add(new FileField({
      name: "picture", maxSelect: 1, maxSize: 5 * 1024 * 1024, protected: true,
      mimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    }))
    partners.fields.add(new TextField({ name: "created_by", max: 255 }))
    partners.fields.add(new TextField({ name: "updated_by", max: 255 }))
    app.save(partners)
  },
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    for (const name of ["notes", "picture", "created_by", "updated_by"]) partners.fields.removeByName(name)
    app.save(partners)
  },
)
