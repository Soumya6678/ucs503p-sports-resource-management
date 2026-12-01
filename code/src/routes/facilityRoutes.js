'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/facilityValidators');
const c = require('../controllers/facilityController');

// ---------------------------------------------------------------- /api/facilities
const facilities = Router();
facilities.use(authenticate);
facilities.get('/', authorize('facility.view'), validate({ query: v.listFacilities }), c.list);
facilities.get('/:id', authorize('facility.view'), validate({ params: idParam }), c.get);
facilities.post('/', authorize('facility.manage'), validate({ body: v.createFacility }), c.create);
facilities.put('/:id', authorize('facility.manage'), validate({ params: idParam, body: v.updateFacility }), c.update);
facilities.post('/:id/blocks', authorize('facility.manage'), validate({ params: idParam, body: v.createBlock }), c.createBlock);
facilities.get('/:id/blocks', authorize('facility.view'), validate({ params: idParam, query: v.blocksQuery }), c.listBlocks);

// ---------------------------------------------------------------- /api/facility-blocks
const blocks = Router();
blocks.use(authenticate);
blocks.patch('/:id/lift', authorize('facility.manage'), validate({ params: idParam }), c.liftBlock);

// ---------------------------------------------------------------- /api/bookings
const bookings = Router();
bookings.use(authenticate);
bookings.get('/availability', authorize('facility.view'), validate({ query: v.availability }), c.availability);
bookings.get('/my', authorize('booking.create'), validate({ query: v.myBookings }), c.myBookings);
bookings.get('/', authorize('booking.view_all'), validate({ query: v.listBookings }), c.listBookings);
bookings.post('/', authorize('booking.create'), validate({ body: v.createBooking }), c.createBooking);
bookings.get('/:id', authorize('booking.create', 'booking.view_all'), validate({ params: idParam }), c.getBooking);
bookings.patch('/:id/cancel', authorize('booking.create', 'booking.manage'), validate({ params: idParam, body: v.cancelBooking }), c.cancelBooking);
bookings.patch('/:id/no-show', authorize('booking.manage'), validate({ params: idParam, body: v.noShow }), c.noShow);

module.exports = { facilities, blocks, bookings };
