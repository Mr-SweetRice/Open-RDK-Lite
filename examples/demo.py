"""Aciona o Open-RDK Lite pelo SDK e pelo serviço oficial do Open-RDK."""

import argparse
import time

import openrdk


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("placa", help="Número de série ou nome atribuído no Open-RDK")
    parser.add_argument("--url", help="Endereço do serviço Open-RDK")
    parser.add_argument("--motor", type=int, choices=range(1, 5),
                        help="Aciona este motor a 20%% durante 0,5 s")
    args = parser.parse_args()

    openrdk.start(service_url=args.url, namespace={})
    try:
        robot = openrdk.motor(args.placa)
        ident = robot.send_raw_cmd("GET INFO")["response"]
        if not ident.startswith("INFO,open_rdk_lite,"):
            raise SystemExit("A placa selecionada não respondeu como Open-RDK Lite.")
        print(ident)
        for command in ("GET ENCODERS", "GET IMU RAW"):
            print(robot.send_raw_cmd(command)["response"])

        if args.motor is not None:
            powers = [0, 0, 0, 0]
            powers[args.motor - 1] = 20
            try:
                robot.send_raw_control("SET MOTORS " + " ".join(map(str, powers)))
                time.sleep(0.5)
                print(robot.send_raw_cmd("GET ENCODERS")["response"])
            finally:
                robot.send_raw_control("SET OUT 0")
    finally:
        openrdk.stop()


if __name__ == "__main__":
    main()
