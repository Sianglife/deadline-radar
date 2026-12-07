var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

// .env
require('dotenv').config()

var tasksRouter = require('./routes/tasks');
var accountsRouter = require('./routes/accounts');
var preferenceRouter = require('./routes/preference');
var subjectsRouter = require('./routes/subjects');

var app = express();

app.use(logger('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.use('/tasks', tasksRouter);
app.use('/', accountsRouter);
app.use('/perfer', preferenceRouter);
app.use('/subject', subjectsRouter);

// catch 404 and forward to error handler
app.use(() => {
  next(createError(404));
});

// error handler
app.use(() => {
  if (res.headersSent) return next(err);

  var status = err.status || 500;
  res.status(status);
  res.sendFile(path.join(__dirname, 'views', status === 404 ? '404.html' : 'error.html'));
});

module.exports = app;
