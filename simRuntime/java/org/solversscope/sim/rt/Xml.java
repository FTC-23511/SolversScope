// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import java.io.*;
import java.lang.reflect.Proxy;
import javax.xml.stream.*;
import org.solversscope.sim.boot.Boot;
import org.xmlpull.v1.XmlPullParser;

/** Android's XML reader (XmlPullParser) on top of Java's, for the SDK's robot configuration reader. */
final class Xml {
    private Xml() {}

    static XmlPullParser parser(File file) throws IOException, XMLStreamException {
        XMLInputFactory factory = XMLInputFactory.newInstance();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        XMLStreamReader r = factory.createXMLStreamReader(new FileInputStream(file));
        int[] event = {XmlPullParser.START_DOCUMENT};
        return (XmlPullParser) Proxy.newProxyInstance(Boot.loader, new Class<?>[] {XmlPullParser.class}, (p, method, a) -> {
            switch (method.getName()) {
                case "getEventType": return event[0];
                case "next": case "nextToken": case "nextTag":
                    while (r.hasNext()) {
                        int e = r.next();
                        if (e == XMLStreamConstants.START_ELEMENT) return event[0] = XmlPullParser.START_TAG;
                        if (e == XMLStreamConstants.END_ELEMENT) return event[0] = XmlPullParser.END_TAG;
                    }
                    return event[0] = XmlPullParser.END_DOCUMENT;
                case "getName": return r.isStartElement() || r.isEndElement() ? r.getLocalName() : null;
                case "getAttributeCount": return r.getAttributeCount();
                case "getAttributeName": return r.getAttributeLocalName((Integer) a[0]);
                case "getAttributeValue": return a.length == 1 ? r.getAttributeValue((Integer) a[0]) : r.getAttributeValue(null, (String) a[1]);
                case "getLineNumber": return r.getLocation().getLineNumber();
                case "getDepth": return 0;
                case "getPositionDescription": return "line " + r.getLocation().getLineNumber();
                default:
                    Class<?> t = method.getReturnType();
                    return t == int.class ? (Object) 0 : t == boolean.class ? (Object) false : null;
            }
        });
    }
}
