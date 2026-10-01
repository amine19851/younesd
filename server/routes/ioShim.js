// io shim centralized so all routes can use it
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

module.exports = { io, setIo };
