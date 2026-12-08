package com.rohanw.kulanook;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Finds the PC running Kula when the saved address is stale (new Wi-Fi, new DHCP lease):
 * sweeps this Wi-Fi's /24 for Kula's /status endpoint.
 */
public final class HostFinder {
    private HostFinder() {}

    /** This device's Wi-Fi IPv4 (e.g. 192.168.135.152), or "" when not on a network. */
    public static String ownAddress() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                        return a.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    /** @return "host:port" of a Kula server on this subnet, or null. */
    public static String find(final int port, final String token) {
        String own = ownAddress();
        int dot = own.lastIndexOf('.');
        if (dot < 0) {
            return null;
        }
        final String prefix = own.substring(0, dot + 1);
        final String self = own;
        List<Callable<String>> tasks = new ArrayList<Callable<String>>();
        for (int i = 1; i <= 254; i++) {
            final String ip = prefix + i;
            if (ip.equals(self)) {
                continue;
            }
            tasks.add(new Callable<String>() {
                public String call() throws Exception {
                    if (!isKula(ip, port, token)) {
                        throw new Exception("no");
                    }
                    return ip;
                }
            });
        }
        ExecutorService pool = Executors.newFixedThreadPool(12);
        try {
            String ip = pool.invokeAny(tasks);
            return ip + ":" + port;
        } catch (Exception e) {
            return null;
        } finally {
            pool.shutdownNow();
        }
    }

    private static boolean isKula(String ip, int port, String token) {
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            conn = (HttpURLConnection) new URL("http://" + ip + ":" + port + "/status").openConnection();
            conn.setConnectTimeout(600);
            conn.setReadTimeout(1200);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            if (conn.getResponseCode() != 200) {
                return false;
            }
            in = conn.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[512];
            int n;
            while ((n = in.read(buf)) >= 0 && bos.size() < 2048) {
                bos.write(buf, 0, n);
            }
            return bos.toString("UTF-8").contains("\"ok\":true");
        } catch (Exception e) {
            return false;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Exception ignored) {
                }
            }
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}
