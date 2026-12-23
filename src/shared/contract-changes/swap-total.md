A computer's memory reading may carry `swapTotalBytes`, its configured swap, from the same operating system observation its swap in use comes from: one `/proc/meminfo` read on Linux, one `vm.swapusage` answer on macOS.
An older computer omits it, so its swap total is unknown, and an older home drops it.
The home drops a total smaller than the swap in use beside it, and keeps the rest of that reading.
