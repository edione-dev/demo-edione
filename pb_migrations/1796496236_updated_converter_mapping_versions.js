/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("pbc_2408769721")

  // update field
  collection.fields.addAt(6, new Field({
    "help": "Target mapping",
    "hidden": false,
    "id": "select1181691900",
    "maxSelect": 1,
    "name": "target",
    "presentable": false,
    "required": true,
    "system": false,
    "type": "select",
    "values": [
      "ORDERS_D96A",
      "ORDERS_D01B"
    ]
  }))

  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("pbc_2408769721")

  // update field
  collection.fields.addAt(6, new Field({
    "help": "",
    "hidden": false,
    "id": "select1181691900",
    "maxSelect": 1,
    "name": "target",
    "presentable": false,
    "required": true,
    "system": false,
    "type": "select",
    "values": [
      "ORDERS_D96A",
      "ORDERS_D01B"
    ]
  }))

  return app.save(collection)
})
