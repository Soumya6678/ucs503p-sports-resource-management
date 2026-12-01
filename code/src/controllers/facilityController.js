'use strict';

const facilityService = require('../services/facilityService');
const bookingService = require('../services/bookingService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const id = (req) => req.valid.params.id;
const paged = (res, { items, meta: m }) => ok(res, items, { meta: m });

module.exports = {
  // facilities
  async list(req, res) { paged(res, await facilityService.list(req.user, req.valid.query)); },
  async get(req, res) { ok(res, await facilityService.get(req.user, id(req))); },
  async create(req, res) { created(res, await facilityService.create(req.user, req.valid.body, meta(req))); },
  async update(req, res) { ok(res, await facilityService.update(req.user, id(req), req.valid.body, meta(req))); },
  async createBlock(req, res) { created(res, await facilityService.createBlock(req.user, id(req), req.valid.body, meta(req))); },
  async listBlocks(req, res) { ok(res, await facilityService.listBlocks(id(req), req.valid.query)); },
  async liftBlock(req, res) { ok(res, await facilityService.liftBlock(req.user, id(req), meta(req))); },

  // bookings
  async availability(req, res) { ok(res, await bookingService.availability(req.user, req.valid.query)); },
  async createBooking(req, res) { created(res, await bookingService.create(req.user, req.valid.body, meta(req))); },
  async myBookings(req, res) { paged(res, await bookingService.listMine(req.user, req.valid.query)); },
  async listBookings(req, res) { paged(res, await bookingService.listAll(req.valid.query)); },
  async getBooking(req, res) { ok(res, await bookingService.get(req.user, id(req))); },
  async cancelBooking(req, res) { ok(res, await bookingService.cancel(req.user, id(req), req.valid.body, meta(req))); },
  async noShow(req, res) { ok(res, await bookingService.markNoShow(req.user, id(req), req.valid.body, meta(req))); },
};
