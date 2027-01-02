"""A desktop's notice server, for a test on a session bus that has none (Tynn #1817). Says each notice as a line of JSON:
{"on": id, "title": ..., "body": ...} when one is put up, {"off": id} when its app takes it off. Shows nothing. An id on a line of
its own input is that notice pressed, as a desktop says it."""
import json
import sys
import threading

import gi

gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib  # noqa: E402

NAME, PATH = 'org.freedesktop.Notifications', '/org/freedesktop/Notifications'
NODE = Gio.DBusNodeInfo.new_for_xml('''<node><interface name="org.freedesktop.Notifications">
<method name="GetCapabilities"><arg type="as" direction="out"/></method>
<method name="GetServerInformation"><arg type="s" direction="out"/><arg type="s" direction="out"/><arg type="s" direction="out"/><arg type="s" direction="out"/></method>
<method name="Notify"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="a{sv}" direction="in"/><arg type="i" direction="in"/><arg type="u" direction="out"/></method>
<method name="CloseNotification"><arg type="u" direction="in"/></method>
<signal name="NotificationClosed"><arg type="u"/><arg type="u"/></signal>
<signal name="ActionInvoked"><arg type="u"/><arg type="s"/></signal>
</interface></node>''')
last, the_bus = 0, None


def say(**what):
    print(json.dumps(what), flush=True)


def called(bus, sender, path, interface, method, args, answer):
    global last, the_bus
    the_bus = bus
    if method == 'GetCapabilities':
        answer.return_value(GLib.Variant('(as)', (['actions', 'body'],)))
    elif method == 'GetServerInformation':
        answer.return_value(GLib.Variant('(ssss)', ('notice-server', 'test', '1', '1.2')))
    elif method == 'Notify':
        _app, replaces, _icon, title, body, *_rest = args.unpack()
        last = replaces or last + 1
        say(on=last, title=title, body=body)
        answer.return_value(GLib.Variant('(u)', (last,)))
    else:
        (which,) = args.unpack()
        say(off=which)
        answer.return_value(None)
        bus.emit_signal(None, PATH, NAME, 'NotificationClosed', GLib.Variant('(uu)', (which, 3)))


def press(which):
    the_bus.emit_signal(None, PATH, NAME, 'ActionInvoked', GLib.Variant('(us)', (which, 'default')))
    say(pressed=which)
    return False


def presses():
    for line in sys.stdin:
        GLib.idle_add(press, int(line))


threading.Thread(target=presses, daemon=True).start()
loop = GLib.MainLoop()
Gio.bus_own_name(Gio.BusType.SESSION, NAME, Gio.BusNameOwnerFlags.NONE,
                 lambda bus, _name: bus.register_object(PATH, NODE.interfaces[0], called, None, None),
                 lambda *_: say(ready=True), lambda *_: (say(lost=True), sys.exit(1)))
loop.run()
